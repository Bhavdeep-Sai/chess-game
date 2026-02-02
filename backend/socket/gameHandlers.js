const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Game = require('../models/Game');
const roomManager = require('../utils/roomManager');
const {
  generateGuestId,
  generateRoomId,
  calculateNewRating,
  algebraicNotation
} = require('../utils/helpers');

// Import chess logic from frontend (we'll need to copy it)
const {
  initializeBoard,
  isValidMove,
  makeMove,
  requiresPromotion,
  isInCheck,
  isCheckmate,
  isStalemate,
  isCastlingMove,
  COLORS,
  PIECES
} = require('../utils/chessLogic');

// Helper function to check and cleanup empty rooms
const cleanupEmptyRoom = async (io, game, roomId) => {
  const hasWhitePlayer = game.isSlotOccupied('white');
  const hasBlackPlayer = game.isSlotOccupied('black');
  
  if (!hasWhitePlayer && !hasBlackPlayer) {
    // Room is completely empty - delete it
    await Game.deleteOne({ roomId });
    roomManager.removeRoom(roomId);
    console.log(`🗑️ AUTO-DELETED empty room ${roomId} - no players remaining`);
    broadcastLobbyUpdate(io);
    return true;
  }
  return false;
};

// Helper function to get online user count
const getOnlineUserCount = (io) => {
  // Get all connected sockets
  const sockets = io.sockets.sockets;

  // Use a Set to track unique users (avoid counting same user with multiple connections)
  const uniqueUsers = new Set();

  sockets.forEach(socket => {
    if (socket.userId) {
      uniqueUsers.add(`user_${socket.userId}`);
    } else if (socket.guestId) {
      uniqueUsers.add(`guest_${socket.guestId}`);
    } else {
      // Count sockets without userId/guestId using socket.id
      // This ensures all connected clients are counted
      uniqueUsers.add(`socket_${socket.id}`);
    }
  });

  return uniqueUsers.size;
};

// Helper function to broadcast online user count
const broadcastUserCount = (io) => {
  const count = getOnlineUserCount(io);
  io.emit('user_count', count);
};

// Helper function to broadcast lobby updates
const broadcastLobbyUpdate = async (io) => {
  try {
    const games = await Game.find({
      gameStatus: 'waiting',
      'settings.isPrivate': false
    })
      .populate('players.white.userId', 'username stats.rating')
      .populate('players.black.userId', 'username stats.rating')
      .populate('createdBy', 'username')
      .sort({ createdAt: -1 })
      .limit(20);

    // Filter out empty rooms and clean them up
    const validGames = [];
    const emptyRoomIds = [];

    for (const game of games) {
      const hasWhitePlayer = game.isSlotOccupied('white');
      const hasBlackPlayer = game.isSlotOccupied('black');
      
      if (!hasWhitePlayer && !hasBlackPlayer) {
        // Room is empty - mark for deletion
        emptyRoomIds.push(game.roomId);
      } else {
        // Room has at least one player - include in lobby
        validGames.push(game);
      }
    }

    // Delete all empty rooms found during broadcast
    if (emptyRoomIds.length > 0) {
      await Game.deleteMany({ roomId: { $in: emptyRoomIds } });
      emptyRoomIds.forEach(roomId => {
        roomManager.removeRoom(roomId);
        console.log(`🗑️ Cleaned up empty room during lobby broadcast: ${roomId}`);
      });
    }

    const gameList = validGames.map(game => ({
      roomId: game.roomId,
      name: game.name || null,
      players: {
        white: game.players.white.userId ? {
          username: game.players.white.userId.username,
          rating: game.players.white.userId.stats.rating
        } : game.players.white.username ? {
          username: game.players.white.username,
          rating: 1200,
          isGuest: true
        } : null,
        black: game.players.black.userId ? {
          username: game.players.black.userId.username,
          rating: game.players.black.userId.stats.rating
        } : game.players.black.username ? {
          username: game.players.black.username,
          rating: 1200,
          isGuest: true
        } : null
      },
      timeControl: game.timeControl,
      settings: {
        hasPassword: !!game.settings.password,
        isPrivate: game.settings.isPrivate
      },
      isPrivate: game.settings.isPrivate,
      createdBy: game.createdBy?.username,
      creator: game.createdBy?.username || game.players.white.username || 'Unknown',
      createdAt: game.createdAt,
      status: game.gameStatus
    }));

    // Broadcast to all connected clients
    io.emit('lobby_update', { games: gameList });
  } catch (error) {
    console.error('Error broadcasting lobby update:', error);
  }
};

// Socket authentication middleware
const socketAuth = async (socket, next) => {
  try {
    const token = socket.handshake.auth.token;
    const guestId = socket.handshake.auth.guestId;
    const guestUsername = socket.handshake.auth.guestUsername;

    if (token) {
      // Authenticated user
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.userId);

      if (user) {
        socket.userId = user._id.toString();
        socket.username = user.username;
        socket.isGuest = false;

        // Update user online status
        user.isOnline = true;
        user.lastSeen = new Date();
        await user.save();

        console.log(`✅ Authenticated user connected: ${user.username} (${socket.id})`);
      } else {
        console.warn(`⚠️ Token provided but user not found (${socket.id})`);
      }
    } else if (guestId && guestUsername) {
      // Guest user
      socket.guestId = guestId;
      socket.username = guestUsername;
      socket.isGuest = true;

      console.log(`✅ Guest user connected: ${guestUsername} (${socket.id})`);
    } else {
      // No authentication provided - allow connection but log warning
      console.warn(`⚠️ Socket connected without authentication (${socket.id})`);
    }

    next();
  } catch (error) {
    console.error('Socket auth error:', error);
    // Still allow connection even on error, but log it
    console.warn(`⚠️ Socket auth failed but allowing connection (${socket.id})`);
    next();
  }
};

// Socket event handlers
const handleConnection = (io) => {
  return async (socket) => {
    // Join user to their personal room for notifications
    if (socket.userId) {
      socket.join(`user_${socket.userId}`);
    }

    // Broadcast updated user count to all clients
    broadcastUserCount(io);

    console.log(`User connected: ${socket.username || 'Unknown'} (${socket.isGuest ? 'Guest' : 'User'}) - Socket ID: ${socket.id}`);

    // Handle request for current user count
    socket.on('request_user_count', () => {
      const count = getOnlineUserCount(io);
      socket.emit('user_count', count);
      console.log(`📊 User ${socket.username} requested user count: ${count}`);
    });

    // ========================================================================
    // CREATE ROOM - Completely rewritten for clarity and reliability
    // ========================================================================
    socket.on('create_room', async (data) => {
      try {
        const { name, timeControl, settings, isGuest, guestUsername } = data;

        // Validate user authentication
        if (!socket.userId && !socket.guestId) {
          socket.emit('error', { message: 'Authentication required to create room' });
          return;
        }

        // Validate guest user has username
        if (socket.isGuest && !guestUsername && !socket.username) {
          socket.emit('error', { message: 'Guest username required' });
          return;
        }

        // Generate unique room ID
        let roomId;
        let attempts = 0;
        do {
          roomId = generateRoomId();
          const existingGame = await Game.findOne({ roomId });
          if (!existingGame) break;
          attempts++;
        } while (attempts < 10);

        if (attempts >= 10) {
          socket.emit('error', { message: 'Unable to generate unique room ID' });
          return;
        }

        // Prepare game data
        const gameData = {
          roomId,
          name: name?.trim() || null,
          timeControl: {
            initialTime: timeControl?.initialTime || 600000,
            increment: timeControl?.increment || 0,
            whiteTime: timeControl?.initialTime || 600000,
            blackTime: timeControl?.initialTime || 600000
          },
          settings: {
            isPrivate: settings?.isPrivate || false,
            password: settings?.password?.trim() || null,
            autoStart: settings?.autoStart || false
          },
          roomType: settings?.isPrivate ? 'private' : 'public'
        };

        // Set creator as white player
        if (socket.userId) {
          // Authenticated user creates room
          gameData.players = {
            white: {
              userId: socket.userId,
              username: socket.username,
              isGuest: false,
              guestId: null,
              socketId: socket.id,
              isReady: false
            },
            black: {
              userId: null,
              username: null,
              isGuest: false,
              guestId: null,
              socketId: null,
              isReady: false
            }
          };
          gameData.createdBy = socket.userId;
        } else if (socket.guestId) {
          // Guest user creates room
          gameData.players = {
            white: {
              userId: null,
              username: guestUsername || socket.username,
              isGuest: true,
              guestId: socket.guestId,
              socketId: socket.id,
              isReady: false
            },
            black: {
              userId: null,
              username: null,
              isGuest: false,
              guestId: null,
              socketId: null,
              isReady: false
            }
          };
        }

        // Create and save game
        const game = new Game(gameData);
        await game.save();

        // Join the socket room
        socket.join(`game_${roomId}`);
        socket.currentRoom = roomId;

        // Track room activity
        roomManager.updateRoomActivity(roomId);
        roomManager.updatePlayerCount(roomId, 1);

        // Notify creator
        socket.emit('room_created', {
          message: 'Game room created successfully',
          roomId: game.roomId,
          game: game.getGameState()
        });

        // Broadcast lobby update for public rooms
        if (!game.settings.isPrivate) {
          setTimeout(() => broadcastLobbyUpdate(io), 100);
        }

        console.log(`✅ Room ${roomId} created by ${socket.username} (${socket.isGuest ? 'Guest' : 'User'})`);

      } catch (error) {
        console.error('❌ Create room error:', error);
        socket.emit('error', { message: error.message || 'Failed to create room' });
      }
    });

    // ========================================================================
    // RECONNECT TO ROOM - Updated to use new model methods
    // ========================================================================
    socket.on('reconnect_to_room', async (data) => {
      try {
        const { roomId } = data;

        const game = await Game.findOne({ roomId })
          .populate('players.white.userId', 'username stats.rating')
          .populate('players.black.userId', 'username stats.rating');

        if (!game) {
          socket.emit('error', { message: 'Game room not found' });
          return;
        }

        // Check if user is a player in this game
        if (!game.isPlayerInGame(socket.userId, socket.guestId)) {
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        // Get player color
        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);

        // Update socket ID
        if (playerColor === 'white') {
          game.players.white.socketId = socket.id;
        } else if (playerColor === 'black') {
          game.players.black.socketId = socket.id;
        }

        await game.save();

        // Join the room
        socket.join(`game_${roomId}`);
        socket.currentRoom = roomId;

        // Update room activity
        roomManager.updateRoomActivity(roomId);

        // Send current game state
        socket.emit('game_state', {
          game: game.getGameState(),
          playerColor: playerColor,
          isSpectator: false
        });

        // Notify others about reconnection
        socket.to(`game_${roomId}`).emit('player_reconnected', {
          username: socket.username,
          isGuest: socket.isGuest,
          color: playerColor
        });

        console.log(`🔄 ${socket.username} reconnected to room ${roomId} as ${playerColor}`);

      } catch (error) {
        console.error('❌ Reconnect to room error:', error);
        socket.emit('error', { message: 'Failed to reconnect to room' });
      }
    });

    // ========================================================================
    // JOIN ROOM - Completely rewritten for clarity and reliability
    // ========================================================================
    socket.on('join_room', async (data) => {
      try {
        const { roomId, password } = data;

        console.log(`📥 JOIN REQUEST from ${socket.username}:`, {
          roomId,
          hasPassword: !!password,
          userId: socket.userId,
          guestId: socket.guestId,
          isGuest: socket.isGuest,
          socketId: socket.id
        });

        // Validate user authentication
        if (!socket.userId && !socket.guestId) {
          console.log(`❌ No authentication - userId: ${socket.userId}, guestId: ${socket.guestId}`);
          socket.emit('error', { message: 'Authentication required to join room' });
          return;
        }

        console.log(`📥 ${socket.username} (${socket.isGuest ? 'Guest' : 'User'}) attempting to join room ${roomId}`);

        // Find the game
        const game = await Game.findOne({ roomId })
          .populate('players.white.userId', 'username stats.rating')
          .populate('players.black.userId', 'username stats.rating');

        if (!game) {
          console.log(`❌ Game room not found: ${roomId}`);
          socket.emit('error', { message: 'Game room not found' });
          return;
        }

        console.log(`✓ Found game ${roomId}:`, {
          white: game.players.white.username || 'empty',
          black: game.players.black.username || 'empty',
          whiteId: game.players.white.userId || game.players.white.guestId,
          blackId: game.players.black.userId || game.players.black.guestId,
          status: game.gameStatus
        });

        // Check if user is already a player in this game (for reconnection)
        const isExistingPlayer = game.isPlayerInGame(socket.userId, socket.guestId);
        
        // Validate password for NEW players joining private rooms
        if (!isExistingPlayer && game.settings.password) {
          if (!password || game.settings.password !== password) {
            console.log(`❌ ${socket.username} provided incorrect password for room ${roomId}`);
            socket.emit('error', { message: 'Incorrect room password' });
            return;
          }
        }

        // Leave any previous game rooms
        const rooms = Array.from(socket.rooms);
        rooms.forEach(room => {
          if (room.startsWith('game_')) {
            socket.leave(room);
          }
        });

        // Remove duplicate connections (same user, different socket)
        const roomSockets = await io.in(`game_${roomId}`).fetchSockets();
        for (const existingSocket of roomSockets) {
          let isDuplicate = false;

          if (socket.userId && existingSocket.userId === socket.userId) {
            isDuplicate = true;
          } else if (socket.guestId && existingSocket.guestId === socket.guestId) {
            isDuplicate = true;
          }

          if (isDuplicate && existingSocket.id !== socket.id) {
            console.log(`🔄 Disconnecting duplicate connection for ${socket.username} (old: ${existingSocket.id}, new: ${socket.id})`);
            existingSocket.disconnect(true);
          }
        }

        // Join the socket room
        socket.join(`game_${roomId}`);
        socket.currentRoom = roomId;

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        let playerJoined = false;
        let playerColor = null;

        // CASE 1: Existing player reconnecting
        if (isExistingPlayer) {
          playerColor = game.getPlayerColor(socket.userId, socket.guestId);
          
          // Update socket ID
          if (playerColor === 'white') {
            game.players.white.socketId = socket.id;
          } else if (playerColor === 'black') {
            game.players.black.socketId = socket.id;
          }

          playerJoined = true;
          console.log(`🔄 ${socket.username} reconnected as ${playerColor} player in room ${roomId}`);
        }
        // CASE 2: New player joining
        else {
          // Prevent self-play
          if (game.isPlayerInGame(socket.userId, socket.guestId)) {
            socket.emit('error', { message: 'You cannot play against yourself' });
            return;
          }

          // Try to join an empty slot
          if (game.isSlotEmpty('white')) {
            // Join as white
            game.players.white = {
              userId: socket.userId || null,
              username: socket.username,
              isGuest: socket.isGuest || false,
              guestId: socket.guestId || null,
              socketId: socket.id,
              isReady: false
            };
            playerColor = 'white';
            playerJoined = true;
            console.log(`✅ ${socket.username} joined as WHITE in room ${roomId}`);
          } else if (game.isSlotEmpty('black')) {
            // Join as black
            game.players.black = {
              userId: socket.userId || null,
              username: socket.username,
              isGuest: socket.isGuest || false,
              guestId: socket.guestId || null,
              socketId: socket.id,
              isReady: false
            };
            playerColor = 'black';
            playerJoined = true;
            console.log(`✅ ${socket.username} joined as BLACK in room ${roomId}`);
          } else {
            console.log(`❌ ${socket.username} - room ${roomId} is full`);
            socket.emit('error', { message: 'Game room is full' });
            return;
          }
        }

        // Save game state
        await game.save();

        // Update player count
        const playerCount = (game.isSlotOccupied('white') ? 1 : 0) + (game.isSlotOccupied('black') ? 1 : 0);
        roomManager.updatePlayerCount(roomId, playerCount);

        // Send game state to the joining player
        socket.emit('game_state', {
          game: game.getGameState(),
          playerColor: playerColor,
          isSpectator: false
        });

        // Notify other players
        socket.to(`game_${roomId}`).emit('player_joined', {
          username: socket.username,
          isGuest: socket.isGuest,
          color: playerColor,
          isSpectator: false
        });

        // Broadcast updated game state to all players in room
        const gameState = game.getGameState();
        const socketsInRoom = await io.in(`game_${roomId}`).fetchSockets();
        
        for (const clientSocket of socketsInRoom) {
          const clientColor = game.getPlayerColor(clientSocket.userId, clientSocket.guestId);
          clientSocket.emit('game_state', {
            game: gameState,
            playerColor: clientColor,
            isSpectator: false
          });
        }

        // Broadcast lobby update for public rooms
        if (!game.settings.isPrivate && playerJoined) {
          setTimeout(() => broadcastLobbyUpdate(io), 100);
        }

        console.log(`✅ ${socket.username} successfully joined room ${roomId} as ${playerColor}`);

      } catch (error) {
        console.error('❌ Join room error:', error);
        console.error('Error details:', error.stack);
        socket.emit('error', { message: error.message || 'Failed to join room' });
      }
    });

    // ========================================================================
    // PLAYER READY - Completely rewritten for clarity and reliability
    // ========================================================================
    socket.on('player_ready', async (data) => {
      try {
        const { roomId } = data;

        console.log(`🎮 ${socket.username} (${socket.isGuest ? 'Guest' : 'User'}) marked ready in room ${roomId}`);

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        // Get player color
        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);

        if (!playerColor) {
          console.log(`❌ ${socket.username} is not a player in room ${roomId}`);
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        // Update ready status
        if (playerColor === 'white') {
          game.players.white.isReady = true;
        } else if (playerColor === 'black') {
          game.players.black.isReady = true;
        }

        console.log(`✅ ${socket.username} (${playerColor}) marked ready in room ${roomId}`);

        // Check if both players exist and are ready
        const whiteExists = game.isSlotOccupied('white');
        const blackExists = game.isSlotOccupied('black');
        const whiteReady = whiteExists && game.players.white.isReady;
        const blackReady = blackExists && game.players.black.isReady;

        console.log(`Ready status in room ${roomId}:`, {
          white: {
            username: game.players.white.username,
            exists: whiteExists,
            ready: game.players.white.isReady,
            finalReady: whiteReady
          },
          black: {
            username: game.players.black.username,
            exists: blackExists,
            ready: game.players.black.isReady,
            finalReady: blackReady
          },
          gameStatus: game.gameStatus
        });

        // Start game if both players are ready
        if (whiteReady && blackReady && game.gameStatus === 'waiting') {
          game.gameStatus = 'active';
          game.startedAt = new Date();
          game.board = initializeBoard();
          game.currentPlayer = 'white';

          // Add game start message to chat
          game.chat.push({
            username: 'System',
            message: 'Game started! White to move.',
            isSystem: true,
            timestamp: new Date()
          });

          console.log(`🎮 Game ${roomId} STARTED!`);

          // Broadcast lobby update (remove from waiting games)
          broadcastLobbyUpdate(io);
        }

        await game.save();

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        // Broadcast game state to all players
        const gameState = game.getGameState();
        const socketsInRoom = await io.in(`game_${roomId}`).fetchSockets();
        
        for (const clientSocket of socketsInRoom) {
          const clientColor = game.getPlayerColor(clientSocket.userId, clientSocket.guestId);
          clientSocket.emit('game_state', {
            game: gameState,
            playerColor: clientColor,
            isSpectator: false
          });
        }

        // If game started, send special event
        if (game.gameStatus === 'active') {
          io.to(`game_${roomId}`).emit('game_started', {
            message: 'Game has started!',
            gameState: game.getGameState()
          });

          io.to(`game_${roomId}`).emit('chat_message', {
            username: 'System',
            message: 'Game started! White to move.',
            isSystem: true,
            timestamp: new Date()
          });
        }

      } catch (error) {
        console.error('❌ Player ready error:', error);
        socket.emit('error', { message: 'Failed to update ready status' });
      }
    });

    // ========================================================================
    // MAKE MOVE - Updated to use new model methods
    // ========================================================================
    socket.on('make_move', async (data) => {
      try {
        const { roomId, from, to, moveStartTime } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        // Verify player is in the game and get their color
        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);

        if (!playerColor) {
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        if (playerColor !== game.currentPlayer) {
          socket.emit('error', { message: 'Not your turn' });
          return;
        }

        // Validate and make the move
        const board = game.board;
        const piece = board[from.row][from.col];

        if (!piece) {
          socket.emit('error', { message: 'No piece at starting position' });
          return;
        }

        if (piece.color !== playerColor) {
          socket.emit('error', { message: 'Not your piece' });
          return;
        }

        if (!isValidMove(board, from.row, from.col, to.row, to.col, game.castlingRights)) {
          // Send invalid move event with piece position for visual feedback
          socket.emit('invalid_move', {
            message: 'Invalid move',
            piece: { row: from.row, col: from.col },
            attemptedMove: { from, to }
          });
          return;
        }

        const capturedPiece = board[to.row][to.col];
        const newBoard = makeMove(board, from.row, from.col, to.row, to.col);

        // Check if move puts own king in check
        if (isInCheck(newBoard, playerColor)) {
          // Send invalid move event with piece position for visual feedback
          socket.emit('invalid_move', {
            message: 'Move would put your king in check',
            piece: { row: from.row, col: from.col },
            attemptedMove: { from, to }
          });
          return;
        }

        // Check if move requires promotion (only after validating the move is legal)
        if (requiresPromotion(board, from.row, from.col, to.row)) {
          // Send promotion request to client
          socket.emit('promotion_required', {
            from,
            to,
            roomId
          });
          return;
        }

        // Update castling rights
        // piece is already declared above

        // If king moves, lose both castling rights for that color
        if (piece.type === 'king') {
          game.castlingRights[playerColor].kingside = false;
          game.castlingRights[playerColor].queenside = false;
        }

        // If rook moves from starting position, lose castling rights for that side
        if (piece.type === 'rook') {
          const rookStartRow = playerColor === 'white' ? 7 : 0;
          if (from.row === rookStartRow) {
            if (from.col === 0) { // Queenside rook
              game.castlingRights[playerColor].queenside = false;
            } else if (from.col === 7) { // Kingside rook
              game.castlingRights[playerColor].kingside = false;
            }
          }
        }

        // If a rook is captured, opponent loses castling rights for that side
        if (capturedPiece && capturedPiece.type === 'rook') {
          const opponentColor = playerColor === 'white' ? 'black' : 'white';
          const rookStartRow = opponentColor === 'white' ? 7 : 0;
          if (to.row === rookStartRow) {
            if (to.col === 0) { // Queenside rook captured
              game.castlingRights[opponentColor].queenside = false;
            } else if (to.col === 7) { // Kingside rook captured
              game.castlingRights[opponentColor].kingside = false;
            }
          }
        }

        // Update game state
        game.board = newBoard;

        // Check for check/checkmate/stalemate before switching turns
        const opponentColor = playerColor === COLORS.WHITE ? COLORS.BLACK : COLORS.WHITE;
        const isOpponentInCheck = isInCheck(newBoard, opponentColor);
        const isOpponentCheckmate = isCheckmate(newBoard, opponentColor);
        const isOpponentStalemate = isStalemate(newBoard, opponentColor);

        // Calculate move time
        const moveTime = moveStartTime ? Date.now() - moveStartTime : 0;

        // Create move record
        const moveRecord = {
          from,
          to,
          piece,
          captured: capturedPiece,
          notation: algebraicNotation(from, to, piece, capturedPiece, isOpponentInCheck, isOpponentCheckmate),
          moveTime,
          timestamp: new Date()
        };

        // Add move (this will switch the turn)
        game.addMove(moveRecord);

        // Handle game end
        if (isOpponentCheckmate) {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: playerColor,
            reason: 'checkmate'
          };

          // Update player stats and ratings
          await updatePlayerStats(game, playerColor, 'checkmate');
        } else if (isOpponentStalemate) {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: null,
            reason: 'stalemate'
          };

          // Update player stats for draw
          await updatePlayerStats(game, null, 'stalemate');
        }

        await game.save();

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        // Broadcast move to all players
        io.to(`game_${roomId}`).emit('move_made', {
          move: moveRecord,
          board: newBoard,
          currentPlayer: game.currentPlayer,
          isCheck: isOpponentInCheck,
          isCheckmate: isOpponentCheckmate,
          isStalemate: isOpponentStalemate,
          gameStatus: game.gameStatus,
          result: game.result
        });

        // Add move to chat as system message
        if (game.gameStatus === 'finished') {
          let systemMessage = '';

          if (isOpponentCheckmate) {
            const winnerName = playerColor === 'white' ?
              (game.players.white.username) :
              (game.players.black.username);
            systemMessage = `${winnerName} wins by checkmate!`;
          } else if (isOpponentStalemate) {
            systemMessage = 'Game drawn by stalemate!';
          }

          if (systemMessage) {
            game.chat.push({
              username: 'System',
              message: systemMessage,
              isSystem: true
            });
            await game.save();

            io.to(`game_${roomId}`).emit('chat_message', {
              username: 'System',
              message: systemMessage,
              isSystem: true,
              timestamp: new Date()
            });
          }
        }

      } catch (error) {
        console.error('Make move error:', error);
        socket.emit('error', { message: 'Failed to make move' });
      }
    });

    // Handle pawn promotion
    socket.on('promote_pawn', async (data) => {
      try {
        const { roomId, from, to, promotion } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        // Verify it's the player's turn
        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);
        if (!playerColor || playerColor !== game.currentPlayer) {
          socket.emit('error', { message: 'Not your turn' });
          return;
        }

        const board = game.board;
        const piece = board[from.row][from.col];

        if (!piece || piece.color !== playerColor) {
          socket.emit('error', { message: 'Invalid piece' });
          return;
        }

        // Validate promotion piece
        const validPromotions = ['queen', 'rook', 'bishop', 'knight'];
        if (!validPromotions.includes(promotion)) {
          socket.emit('error', { message: 'Invalid promotion piece' });
          return;
        }

        if (!requiresPromotion(board, from.row, from.col, to.row)) {
          socket.emit('error', { message: 'Move does not require promotion' });
          return;
        }

        if (!isValidMove(board, from.row, from.col, to.row, to.col, game.castlingRights)) {
          // Send invalid move event with piece position for visual feedback
          socket.emit('invalid_move', {
            message: 'Invalid move',
            piece: { row: from.row, col: from.col },
            attemptedMove: { from, to }
          });
          return;
        }

        const capturedPiece = board[to.row][to.col];
        const newBoard = makeMove(board, from.row, from.col, to.row, to.col, promotion);

        // Check if move puts own king in check
        if (isInCheck(newBoard, playerColor)) {
          // Send invalid move event with piece position for visual feedback
          socket.emit('invalid_move', {
            message: 'Move would put your king in check',
            piece: { row: from.row, col: from.col },
            attemptedMove: { from, to }
          });
          return;
        }

        // Update game state
        game.board = newBoard;

        // Update castling rights based on the move
        const colorKey = playerColor === COLORS.WHITE ? 'white' : 'black';
        const opponentColorKey = playerColor === COLORS.WHITE ? 'black' : 'white';

        // If king moved, disable all castling for that color
        if (piece.type === 'king') {
          game.castlingRights[colorKey].kingside = false;
          game.castlingRights[colorKey].queenside = false;
        }

        // If rook moved, disable castling on that side
        if (piece.type === 'rook') {
          // Check if it's a corner rook
          if (from.row === 0 || from.row === 7) {
            if (from.col === 0) {
              // Queenside rook moved
              game.castlingRights[colorKey].queenside = false;
            } else if (from.col === 7) {
              // Kingside rook moved
              game.castlingRights[colorKey].kingside = false;
            }
          }
        }

        // If a rook was captured, disable opponent's castling on that side
        if (capturedPiece && capturedPiece.type === 'rook') {
          // Check if captured rook was on back rank corner
          if (to.row === 0 || to.row === 7) {
            if (to.col === 0) {
              // Queenside rook captured
              game.castlingRights[opponentColorKey].queenside = false;
            } else if (to.col === 7) {
              // Kingside rook captured
              game.castlingRights[opponentColorKey].kingside = false;
            }
          }
        }

        // Check for check/checkmate/stalemate before switching turns
        const opponentColor = playerColor === COLORS.WHITE ? COLORS.BLACK : COLORS.WHITE;
        const isOpponentInCheck = isInCheck(newBoard, opponentColor);
        const isOpponentCheckmate = isCheckmate(newBoard, opponentColor);
        const isOpponentStalemate = isStalemate(newBoard, opponentColor);

        // Create move record with promotion
        const moveRecord = {
          from,
          to,
          piece,
          captured: capturedPiece,
          promotion,
          notation: algebraicNotation(from, to, piece, capturedPiece, isOpponentInCheck, isOpponentCheckmate, promotion),
          timestamp: new Date()
        };

        // Add move (this will switch the turn)
        game.addMove(moveRecord);

        // Handle game end
        if (isOpponentCheckmate) {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: playerColor,
            reason: 'checkmate'
          };

          // Update player stats and ratings
          await updatePlayerStats(game, playerColor, 'checkmate');
        } else if (isOpponentStalemate) {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: null,
            reason: 'stalemate'
          };

          // Update player stats for draw
          await updatePlayerStats(game, null, 'stalemate');
        }

        await game.save();

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        // Broadcast move to all players
        io.to(`game_${roomId}`).emit('move_made', {
          move: moveRecord,
          board: newBoard,
          currentPlayer: game.currentPlayer,
          isCheck: isOpponentInCheck,
          isCheckmate: isOpponentCheckmate,
          isStalemate: isOpponentStalemate,
          gameStatus: game.gameStatus,
          result: game.result
        });

        // Add promotion message to chat
        let endMessage = '';
        game.chat.push({
          username: 'System',
          message: `${socket.username} promoted pawn to ${promotion}`,
          isSystem: true
        });

        // Add game end message if applicable
        if (game.gameStatus === 'finished') {
          if (isOpponentCheckmate) {
            const winnerName = playerColor === 'white' ? game.players.white.username : game.players.black.username;
            endMessage = `${winnerName} wins by checkmate!`;
          } else if (isOpponentStalemate) {
            endMessage = 'Game drawn by stalemate!';
          }

          if (endMessage) {
            game.chat.push({
              username: 'System',
              message: endMessage,
              isSystem: true
            });
          }
        }

        await game.save();

        io.to(`game_${roomId}`).emit('chat_message', {
          username: 'System',
          message: `${socket.username} promoted pawn to ${promotion}`,
          isSystem: true,
          timestamp: new Date()
        });

        // Send end message if game finished
        if (endMessage) {
          io.to(`game_${roomId}`).emit('chat_message', {
            username: 'System',
            message: endMessage,
            isSystem: true,
            timestamp: new Date()
          });
        }

      } catch (error) {
        console.error('Promote pawn error:', error);
        socket.emit('error', { message: 'Failed to promote pawn' });
      }
    });

    // Handle chat messages
    socket.on('send_message', async (data) => {
      try {
        const { roomId, message } = data;

        if (!message || message.trim().length === 0) {
          return;
        }

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        // Check if user is in the game
        const isPlayer = game.isPlayer(socket.userId, socket.guestId);

        if (!isPlayer) {
          socket.emit('error', { message: 'You are not in this game' });
          return;
        }

        const chatMessage = {
          userId: socket.userId || null,
          username: socket.username,
          message: message.trim(),
          timestamp: new Date(),
          isSystem: false
        };

        game.chat.push(chatMessage);
        await game.save();

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        // Broadcast to all users in the room
        io.to(`game_${roomId}`).emit('chat_message', chatMessage);

      } catch (error) {
        console.error('Send message error:', error);
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    // Handle game resignation
    socket.on('resign', async (data) => {
      try {
        const { roomId } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);
        if (!playerColor) {
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        // End the game
        game.gameStatus = 'finished';
        game.endedAt = new Date();
        game.result = {
          winner: playerColor === 'white' ? 'black' : 'white',
          reason: 'resignation'
        };

        // Update player stats
        await updatePlayerStats(game, game.result.winner, 'resignation');

        await game.save();

        // Track room activity
        roomManager.updateRoomActivity(roomId);

        // Add resignation message to chat
        game.chat.push({
          username: 'System',
          message: `${socket.username} resigned. ${game.result.winner === 'white' ?
            game.players.white.username : game.players.black.username} wins!`,
          isSystem: true
        });
        await game.save();

        // Broadcast to all players
        io.to(`game_${roomId}`).emit('game_ended', {
          result: game.result,
          gameStatus: game.gameStatus
        });

        io.to(`game_${roomId}`).emit('chat_message', {
          username: 'System',
          message: `${socket.username} resigned. ${game.result.winner === 'white' ?
            game.players.white.username : game.players.black.username} wins!`,
          isSystem: true,
          timestamp: new Date()
        });

      } catch (error) {
        console.error('Resign error:', error);
        socket.emit('error', { message: 'Failed to resign' });
      }
    });

    // Handle timeout
    socket.on('declare_timeout', async (data) => {
      try {
        const { roomId, timeoutColor } = data;
        console.log('Timeout declared:', { roomId, timeoutColor, by: socket.username });

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        // Declare timeout
        await game.declareTimeout(timeoutColor);
        await updatePlayerStats(game);

        // Add timeout message to chat
        const winnerColor = timeoutColor === 'white' ? 'black' : 'white';
        const winnerName = winnerColor === 'white' ? game.players.white.username : game.players.black.username;
        const loserName = timeoutColor === 'white' ? game.players.white.username : game.players.black.username;

        game.chat.push({
          username: 'System',
          message: `${loserName} ran out of time. ${winnerName} wins by timeout!`,
          isSystem: true
        });
        await game.save();

        // Broadcast to all players
        io.to(`game_${roomId}`).emit('game_ended', {
          result: game.result,
          gameStatus: game.gameStatus
        });

        io.to(`game_${roomId}`).emit('chat_message', {
          username: 'System',
          message: `${loserName} ran out of time. ${winnerName} wins by timeout!`,
          isSystem: true,
          timestamp: new Date()
        });

      } catch (error) {
        console.error('Timeout error:', error);
        socket.emit('error', { message: 'Failed to handle timeout' });
      }
    });

    // Handle draw offer
    socket.on('offer_draw', async (data) => {
      try {
        const { roomId } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);
        if (!playerColor) {
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        // Set draw offer state
        game.drawOffer = {
          from: playerColor,
          timestamp: new Date()
        };
        await game.save();

        console.log(`${socket.username} (${playerColor}) offered a draw in room ${roomId}`);

        // Notify the other player about the draw offer
        socket.to(`game_${roomId}`).emit('draw_offered', {
          from: playerColor,
          fromUsername: socket.username,
          timestamp: new Date()
        });

        // Confirm to the offering player
        socket.emit('draw_offer_sent', {
          message: 'Draw offer sent'
        });

        // Add system message to chat
        game.chat.push({
          username: 'System',
          message: `${socket.username} offered a draw`,
          isSystem: true
        });
        await game.save();

        io.to(`game_${roomId}`).emit('chat_message', {
          username: 'System',
          message: `${socket.username} offered a draw`,
          isSystem: true,
          timestamp: new Date()
        });

      } catch (error) {
        console.error('Offer draw error:', error);
        socket.emit('error', { message: 'Failed to offer draw' });
      }
    });

    // Handle draw response
    socket.on('respond_draw', async (data) => {
      try {
        const { roomId, accept } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game not found' });
          return;
        }

        if (game.gameStatus !== 'active') {
          socket.emit('error', { message: 'Game is not active' });
          return;
        }

        if (!game.drawOffer) {
          socket.emit('error', { message: 'No draw offer to respond to' });
          return;
        }

        const playerColor = game.getPlayerColor(socket.userId, socket.guestId);
        if (!playerColor) {
          socket.emit('error', { message: 'You are not a player in this game' });
          return;
        }

        // Check if this player can respond to the draw offer
        if (game.drawOffer.from === playerColor) {
          socket.emit('error', { message: 'You cannot respond to your own draw offer' });
          return;
        }

        console.log(`${socket.username} (${playerColor}) ${accept ? 'accepted' : 'declined'} draw offer in room ${roomId}`);

        if (accept) {
          // Accept draw - end the game
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: null,
            reason: 'draw_agreed'
          };
          game.drawOffer = null;

          await game.save();

          // Update player stats for draw
          await updatePlayerStats(game, null, 'draw');

          // Notify all players
          io.to(`game_${roomId}`).emit('game_ended', {
            result: game.result,
            gameStatus: 'finished',
            message: 'Game ended in a draw by agreement'
          });

          // Add system message to chat
          game.chat.push({
            username: 'System',
            message: `Draw accepted! Game ended in a draw`,
            isSystem: true
          });
          await game.save();

          io.to(`game_${roomId}`).emit('chat_message', {
            username: 'System',
            message: `Draw accepted! Game ended in a draw`,
            isSystem: true,
            timestamp: new Date()
          });

        } else {
          // Decline draw - clear the offer and continue game
          game.drawOffer = null;
          await game.save();

          // Notify all players
          io.to(`game_${roomId}`).emit('draw_declined', {
            by: playerColor,
            byUsername: socket.username
          });

          // Add system message to chat
          game.chat.push({
            username: 'System',
            message: `${socket.username} declined the draw offer`,
            isSystem: true
          });
          await game.save();

          io.to(`game_${roomId}`).emit('chat_message', {
            username: 'System',
            message: `${socket.username} declined the draw offer`,
            isSystem: true,
            timestamp: new Date()
          });
        }

        // Track room activity
        roomManager.updateRoomActivity(roomId);

      } catch (error) {
        console.error('Respond draw error:', error);
        socket.emit('error', { message: 'Failed to respond to draw offer' });
      }
    });

    // Handle close room (host only)
    socket.on('close_room', async (data, callback) => {
      try {
        console.log(`[CLOSE_ROOM] Request received from ${socket.username} (userId: ${socket.userId}, guestId: ${socket.guestId}) for room: ${data.roomId}`);
        
        const { roomId } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          console.log(`[CLOSE_ROOM] Game room not found: ${roomId}`);
          socket.emit('error', { message: 'Game room not found' });
          if (callback) callback({ success: false, error: 'Room not found' });
          return;
        }

        // Verify the requester is the host (creator)
        const whiteUserId = game.players.white.userId?._id ?
          game.players.white.userId._id.toString() :
          game.players.white.userId?.toString();

        const isHost = (whiteUserId === socket.userId) ||
          (game.players.white.guestId === socket.guestId);

        console.log(`[CLOSE_ROOM] Host verification - whiteUserId: ${whiteUserId}, socket.userId: ${socket.userId}, socket.guestId: ${socket.guestId}, isHost: ${isHost}`);

        if (!isHost) {
          console.log(`[CLOSE_ROOM] Permission denied - not the host`);
          socket.emit('error', { message: 'Only the host can close the room' });
          if (callback) callback({ success: false, error: 'Not host' });
          return;
        }

        console.log(`[CLOSE_ROOM] Room ${roomId} being closed by host ${socket.username}`);

        // Notify all players in the room BEFORE any cleanup
        io.in(`game_${roomId}`).emit('room_closed', {
          message: 'The host has closed the room',
          roomId: roomId
        });
        
        console.log(`[CLOSE_ROOM] Emitted room_closed event to all clients in room ${roomId}`);

        // Send acknowledgment to the host immediately
        if (callback) callback({ success: true });

        // Give clients time to process the event and navigate away
        await new Promise(resolve => setTimeout(resolve, 500));

        // Get all sockets in the room after delay
        const roomSockets = await io.in(`game_${roomId}`).fetchSockets();

        // Delete the room from database
        await Game.deleteOne({ roomId });
        roomManager.removeRoom(roomId);
        console.log(`[CLOSE_ROOM] Room ${roomId} deleted from database`);

        // Disconnect all sockets from the room
        for (const clientSocket of roomSockets) {
          clientSocket.leave(`game_${roomId}`);
          clientSocket.currentRoom = null;
        }

        // Broadcast lobby update to all clients
        broadcastLobbyUpdate(io);
        
        console.log(`[CLOSE_ROOM] Room ${roomId} closed successfully`);

      } catch (error) {
        console.error('[CLOSE_ROOM] Error:', error);
        socket.emit('error', { message: 'Failed to close room' });
        if (callback) callback({ success: false, error: error.message });
      }
    });

    // Handle kick player (host only)
    socket.on('kick_player', async (data) => {
      try {
        const { roomId, playerColor } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          socket.emit('error', { message: 'Game room not found' });
          return;
        }

        // Verify the requester is the host (white player/creator)
        const whiteUserId = game.players.white.userId?._id ?
          game.players.white.userId._id.toString() :
          game.players.white.userId?.toString();

        const isHost = (whiteUserId === socket.userId) ||
          (game.players.white.guestId === socket.guestId);

        if (!isHost) {
          socket.emit('error', { message: 'Only the host can kick players' });
          return;
        }

        // Can't kick yourself
        if (playerColor === 'white') {
          socket.emit('error', { message: 'You cannot kick yourself' });
          return;
        }

        // Get the player to kick
        const playerToKick = playerColor === 'black' ? game.players.black : null;

        if (!playerToKick || (!playerToKick.userId && !playerToKick.guestId)) {
          socket.emit('error', { message: 'No player to kick' });
          return;
        }

        const kickedUsername = playerToKick.username;
        const kickedSocketId = playerToKick.socketId;

        // Clear the player slot
        game.players.black = {
          userId: null,
          username: null,
          isGuest: false,
          guestId: null,
          socketId: null,
          isReady: false
        };

        await game.save();

        // Notify the kicked player
        if (kickedSocketId) {
          io.to(kickedSocketId).emit('kicked_from_room', {
            message: 'You have been removed from the room by the host'
          });

          // Remove them from the socket room
          const kickedSocket = await io.sockets.sockets.get(kickedSocketId);
          if (kickedSocket) {
            kickedSocket.leave(`game_${roomId}`);
            kickedSocket.currentRoom = null;
          }
        }

        // Notify all remaining players and send updated game state
        io.in(`game_${roomId}`).emit('chat_message', {
          username: 'System',
          message: `${kickedUsername} was removed from the room`,
          isSystem: true,
          timestamp: new Date()
        });

        // Broadcast updated game state to all remaining players
        const roomSockets = await io.in(`game_${roomId}`).fetchSockets();
        for (const clientSocket of roomSockets) {
          const clientPlayerColor = game.getPlayerColor(
            clientSocket.userId,
            clientSocket.guestId
          );

          clientSocket.emit('game_state', {
            game: game.getGameState(),
            playerColor: clientPlayerColor,
            isSpectator: false
          });
        }

        // Broadcast lobby update
        broadcastLobbyUpdate(io);

        console.log(`${kickedUsername} kicked from room ${roomId} by ${socket.username}`);

      } catch (error) {
        console.error('Kick player error:', error);
        socket.emit('error', { message: 'Failed to kick player' });
      }
    });

    // Handle explicit leave room
    socket.on('leave_room', async (data) => {
      try {
        const { roomId } = data;

        const game = await Game.findOne({ roomId });
        if (!game) {
          console.log(`⚠️ Leave room: Game ${roomId} not found`);
          return;
        }

        let playerLeft = false;
        let playerColor = null;

        // Get player color
        playerColor = game.getPlayerColor(socket.userId, socket.guestId);

        // Remove player from their slot
        if (playerColor === 'white') {
          game.players.white = {
            userId: null,
            username: null,
            isGuest: false,
            guestId: null,
            socketId: null,
            isReady: false
          };
          playerLeft = true;
        } else if (playerColor === 'black') {
          game.players.black = {
            userId: null,
            username: null,
            isGuest: false,
            guestId: null,
            socketId: null,
            isReady: false
          };
          playerLeft = true;
        }

        // Check if room is now empty and should be deleted
        const roomDeleted = await cleanupEmptyRoom(io, game, roomId);
        if (roomDeleted) {
          // Leave the socket room
          socket.leave(`game_${roomId}`);
          socket.currentRoom = null;
          console.log(`✅ ${socket.username} left and room ${roomId} was deleted (empty)`);
          return;
        }

        // If in active game and player left, end the game
        if (playerLeft && game.gameStatus === 'active') {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: playerColor === 'white' ? 'black' : 'white',
            reason: 'resignation'
          };

          // Add leave message to chat
          game.chat.push({
            username: 'System',
            message: `${socket.username} left the game. ${game.result.winner} wins!`,
            isSystem: true,
            timestamp: new Date()
          });
        }

        await game.save();

        // Leave the socket room
        socket.leave(`game_${roomId}`);
        socket.currentRoom = null;

        // Notify others and send updated game state
        socket.to(`game_${roomId}`).emit('player_left', {
          username: socket.username,
          isGuest: socket.isGuest,
          playerColor: playerColor,
          gameStatus: game.gameStatus,
          result: game.result
        });

        // Broadcast updated game state to all remaining players
        const roomSockets = await io.in(`game_${roomId}`).fetchSockets();
        for (const clientSocket of roomSockets) {
          const clientPlayerColor = game.getPlayerColor(
            clientSocket.userId,
            clientSocket.guestId
          );

          clientSocket.emit('game_state', {
            game: game.getGameState(),
            playerColor: clientPlayerColor,
            isSpectator: false
          });
        }

        if (playerLeft && game.gameStatus === 'finished') {
          socket.to(`game_${roomId}`).emit('game_ended', {
            result: game.result,
            gameStatus: game.gameStatus
          });

          socket.to(`game_${roomId}`).emit('chat_message', {
            username: 'System',
            message: `${socket.username} left the game. ${game.result.winner} wins!`,
            isSystem: true,
            timestamp: new Date()
          });
        }

        // Broadcast lobby update if game status changed or player left from waiting room
        if (playerLeft) {
          broadcastLobbyUpdate(io);
        }

        console.log(`✅ ${socket.username} left room ${roomId} as ${playerColor}`);

      } catch (error) {
        console.error('❌ Leave room error:', error);
      }
    });

    // Handle disconnection
    socket.on('disconnect', async () => {
      console.log(`❌ User disconnected: ${socket.username || 'Unknown'} (${socket.isGuest ? 'Guest' : 'User'}) - Socket ID: ${socket.id}`);

      try {
        // Update user offline status
        if (socket.userId) {
          const user = await User.findById(socket.userId);
          if (user) {
            user.isOnline = false;
            user.lastSeen = new Date();
            await user.save();
            console.log(`Updated offline status for user: ${user.username}`);
          }
        }

        // Handle game room disconnection
        if (socket.currentRoom) {
          console.log(`User was in room: ${socket.currentRoom}`);
          const game = await Game.findOne({ roomId: socket.currentRoom });
          if (game) {
            let playerLeft = false;
            let playerColor = null;

            // Check if the disconnecting socket was actually an active player
            const wasWhitePlayer = game.players.white.socketId === socket.id;
            const wasBlackPlayer = game.players.black.socketId === socket.id;

            // For waiting games, completely clear the player slot when they disconnect
            // Get player color first
            playerColor = game.getPlayerColor(socket.userId, socket.guestId);

            // For WAITING games: completely clear the player slot
            // For ACTIVE games: only clear socketId (allow reconnection)
            if (playerColor) {
              if (game.gameStatus === 'waiting') {
                // Clear the entire player slot for waiting games
                if (playerColor === 'white') {
                  game.players.white = {
                    userId: null,
                    username: null,
                    isGuest: false,
                    guestId: null,
                    socketId: null,
                    isReady: false
                  };
                } else if (playerColor === 'black') {
                  game.players.black = {
                    userId: null,
                    username: null,
                    isGuest: false,
                    guestId: null,
                    socketId: null,
                    isReady: false
                  };
                }
                playerLeft = true;
              } else if (game.gameStatus === 'active') {
                // Only clear socketId for active games (allow rejoin)
                if (playerColor === 'white') {
                  game.players.white.socketId = null;
                } else if (playerColor === 'black') {
                  game.players.black.socketId = null;
                }
                playerLeft = false; // Don't count as "left" for active games, just disconnected
              }
            }

            // Check if room is now empty after disconnect
            const roomDeleted = await cleanupEmptyRoom(io, game, socket.currentRoom);
            if (roomDeleted) {
              broadcastUserCount(io);
              return;
            }

            // For active games with all players disconnected
            if (game.gameStatus === 'active') {
              const bothPlayersDisconnected = !game.players.white.socketId && !game.players.black.socketId;
              const isGuestOnlyRoom = !game.players.white.userId && !game.players.black.userId;

              if (bothPlayersDisconnected) {
                if (isGuestOnlyRoom) {
                  // Delete guest-only active games immediately
                  await Game.deleteOne({ roomId: socket.currentRoom });
                  roomManager.removeRoom(socket.currentRoom);
                  console.log(`🗑️ Deleted guest-only active game ${socket.currentRoom} - all players disconnected`);
                  broadcastLobbyUpdate(io);
                  broadcastUserCount(io);
                  return;
                }
                // Mark authenticated user games as abandoned but don't delete
                // (handled by room manager cleanup later)
              }
            }

            await game.save();

            // Notify others in the room about disconnection
            if (playerColor) {
              socket.to(`game_${socket.currentRoom}`).emit('player_disconnected', {
                username: socket.username,
                isGuest: socket.isGuest,
                playerColor: playerColor,
                isSpectator: false
              });

              // Add chat message for active game disconnections
              if (game.gameStatus === 'active') {
                socket.to(`game_${socket.currentRoom}`).emit('chat_message', {
                  username: 'System',
                  message: `${socket.username} disconnected.`,
                  isSystem: true,
                  timestamp: new Date()
                });
              }
            }

            // Broadcast lobby update if player left during waiting
            if (playerLeft) {
              broadcastLobbyUpdate(io);
            }
          }
        }

        // Always broadcast updated user count after disconnection
        const newCount = getOnlineUserCount(io);
        console.log(`📊 Broadcasting user count after disconnect: ${newCount} online users`);
        broadcastUserCount(io);

      } catch (error) {
        console.error('Disconnect error:', error);
        // Still broadcast user count even if there was an error
        const newCount = getOnlineUserCount(io);
        console.log(`📊 Broadcasting user count after error: ${newCount} online users`);
        broadcastUserCount(io);
      }
    });
  };
};

// Helper function to update player statistics
const updatePlayerStats = async (game, winnerColor, reason) => {
  try {
    const whitePlayer = game.players.white;
    const blackPlayer = game.players.black;

    // Only update stats for registered users
    if (whitePlayer.userId) {
      const user = await User.findById(whitePlayer.userId);
      if (user) {
        user.stats.gamesPlayed += 1;
        if (winnerColor === 'white') {
          user.stats.gamesWon += 1;
        } else if (winnerColor === 'black') {
          user.stats.gamesLost += 1;
        } else {
          user.stats.gamesDrawn += 1;
        }

        // Update rating if both players are registered
        if (blackPlayer.userId) {
          const blackUser = await User.findById(blackPlayer.userId);
          if (blackUser) {
            const result = winnerColor === 'white' ? 'win' :
              winnerColor === 'black' ? 'loss' : 'draw';
            user.stats.rating = calculateNewRating(
              user.stats.rating,
              blackUser.stats.rating,
              result
            );
          }
        }

        await user.save();
      }
    }

    if (blackPlayer.userId) {
      const user = await User.findById(blackPlayer.userId);
      if (user) {
        user.stats.gamesPlayed += 1;
        if (winnerColor === 'black') {
          user.stats.gamesWon += 1;
        } else if (winnerColor === 'white') {
          user.stats.gamesLost += 1;
        } else {
          user.stats.gamesDrawn += 1;
        }

        // Update rating if both players are registered
        if (whitePlayer.userId) {
          const whiteUser = await User.findById(whitePlayer.userId);
          if (whiteUser) {
            const result = winnerColor === 'black' ? 'win' :
              winnerColor === 'white' ? 'loss' : 'draw';
            user.stats.rating = calculateNewRating(
              user.stats.rating,
              whiteUser.stats.rating,
              result
            );
          }
        }

        await user.save();
      }
    }
  } catch (error) {
    console.error('Update stats error:', error);
  }
};

module.exports = { socketAuth, handleConnection };
