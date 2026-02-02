import React, { useState, useEffect, useCallback, useRef } from 'react';
import RoomLobby from './RoomLobby';
import GameBoard from './GameBoard';
import Results from './Results';
import socketService from '../services/socket';
import { gamesApi } from '../services/api';
import { getLegalMovesWithTypes } from '../utils/chess';
import showToast from '../utils/toast';
import CustomAlert from './CustomAlert';

const MultiplayerChessBoard = ({ roomId, playerColor: initialPlayerColor, isGuest, guestData, onLeaveGame, password }) => {
  const isCleaningUp = useRef(false);
  const [gameState, setGameState] = useState(null);
  const [playerColor, setPlayerColor] = useState(initialPlayerColor);
  const [selectedSquare, setSelectedSquare] = useState(null);
  const [possibleMoves, setPossibleMoves] = useState([]);
  const [captureMoves, setCaptureMoves] = useState([]);
  const [isMyTurn, setIsMyTurn] = useState(false);
  const [gameStatus, setGameStatus] = useState('waiting');
  const [timeLeft, setTimeLeft] = useState({ white: 0, black: 0 });
  const [isReady, setIsReady] = useState(false);
  const [messages, setMessages] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [isInCheck, setIsInCheck] = useState(false);
  const [promotionData, setPromotionData] = useState(null);
  const [bothPlayersReady, setBothPlayersReady] = useState(false);
  const [capturedPieces, setCapturedPieces] = useState({ white: [], black: [] });
  const [moveStartTime, setMoveStartTime] = useState(null);
  const [lastMoveTime, setLastMoveTime] = useState(null);
  const [lastMove, setLastMove] = useState(null);
  const [invalidMovePiece, setInvalidMovePiece] = useState(null); // For tracking invalid move animation
  const [drawOffer, setDrawOffer] = useState(null); // For tracking draw offers
  const [showDrawOfferDialog, setShowDrawOfferDialog] = useState(false); // For showing draw offer dialog
  const [alertConfig, setAlertConfig] = useState({ isOpen: false, title: '', message: '', onConfirm: null, type: 'info' });

  // Initialize socket connection
  useEffect(() => {
    const connectSocket = () => {
      if (isGuest && guestData) {
        socketService.connectAsGuest(guestData.id, guestData.username);
      } else {
        socketService.connect();
      }
    };

    connectSocket();

    // Track if component is still mounted
    let isMounted = true;
    let hasJoinedRoom = false;

    // Function to join room
    const joinRoomWhenReady = () => {
      if (!isMounted || isCleaningUp.current) {
        console.log('Not joining room - component unmounted or cleaning up');
        return;
      }

      if (!roomId) {
        console.log('No roomId provided');
        return;
      }

      if (!socketService.isSocketConnected()) {
        console.log('Socket not connected yet, waiting...');
        return;
      }

      if (hasJoinedRoom) {
        console.log('Already joined room');
        return;
      }

      console.log(`[MultiplayerChessBoard] Joining room ${roomId} as ${isGuest ? 'guest' : 'user'}`);
      socketService.joinRoom(roomId, false, password);
      hasJoinedRoom = true;
      setConnectionStatus('connected');
    };

    // Handle socket connection status
    const handleConnect = () => {
      console.log('Socket connected event received');
      if (!isMounted || isCleaningUp.current) return;
      
      // Wait a bit for authentication to complete before joining room
      setTimeout(() => {
        joinRoomWhenReady();
      }, 500);
    };

    const handleDisconnect = () => {
      console.log('Socket disconnected');
      if (!isMounted) return;
      setConnectionStatus('connecting');
      hasJoinedRoom = false;
    };

    // Listen for socket events
    socketService.on('connect', handleConnect);
    socketService.on('disconnect', handleDisconnect);

    // CRITICAL FIX: If socket is already connected, join immediately
    // This happens when navigating from lobby (socket is already connected)
    if (socketService.isSocketConnected()) {
      console.log('Socket already connected, joining room immediately');
      setTimeout(() => {
        joinRoomWhenReady();
      }, 100); // Small delay to ensure component is fully mounted
    }

    return () => {
      isMounted = false;
      socketService.off('connect', handleConnect);
      socketService.off('disconnect', handleDisconnect);
      // DON'T call removeAllListeners() - it breaks lobby socket listeners!
      // Clear current room when component unmounts
      if (!isCleaningUp.current) {
        socketService.clearCurrentRoom();
      }
    };
  }, [isGuest, guestData, roomId, password]);

  // Calculate captured pieces from moves
  const calculateCapturedPieces = useCallback((moves) => {
    const captured = { white: [], black: [] };

    if (!moves || !Array.isArray(moves)) return captured;

    moves.forEach(move => {
      if (move.captured) {
        // The piece was captured by the player who made the move
        // So if white moved and captured a piece, white gets the captured piece
        const capturedBy = move.piece?.color || 'white'; // Default to white if not specified
        captured[capturedBy].push(move.captured);
      }
    });

    return captured;
  }, []);

  // Update captured pieces when game state changes
  useEffect(() => {
    if (gameState?.moves) {
      const newCapturedPieces = calculateCapturedPieces(gameState.moves);
      setCapturedPieces(newCapturedPieces);
    }
  }, [gameState?.moves, calculateCapturedPieces]);

  // Update isMyTurn when gameState or playerColor changes
  useEffect(() => {
    if (gameState && playerColor) {
      const myTurn = gameState.currentPlayer === playerColor;
      setIsMyTurn(myTurn);
    } else {
      setIsMyTurn(false);
    }
  }, [gameState, playerColor]);

  const loadGameState = useCallback(async () => {
    if (isCleaningUp.current) return; // Don't load if cleaning up
    try {
      const response = await gamesApi.getGame(roomId, isGuest ? guestData.id : null);
      const gameData = response.data.game;
      if (isCleaningUp.current) return; // Check again after async call
      setGameState(gameData);
      setPlayerColor(response.data.playerColor); // Update player color from API

      // Check if both players are ready AND exist (check all identification methods)
      const hasWhitePlayer = gameData.players?.white?.userId || gameData.players?.white?.guestId || gameData.players?.white?.username;
      const hasBlackPlayer = gameData.players?.black?.userId || gameData.players?.black?.guestId || gameData.players?.black?.username;
      const whiteReady = gameData.players?.white?.isReady || false;
      const blackReady = gameData.players?.black?.isReady || false;
      setBothPlayersReady(hasWhitePlayer && hasBlackPlayer && whiteReady && blackReady);

    } catch {
      showToast.error('Failed to load game state');
    }
  }, [roomId, isGuest, guestData]);

  const handleLeaveGame = useCallback(() => {
    // Leave the room through socket
    if (socketService.isSocketConnected() && roomId) {
      socketService.leaveRoom(roomId);
    }

    // Clear the current room but keep socket connected
    socketService.clearCurrentRoom();

    // Call the parent handler to navigate back to lobby
    onLeaveGame();
  }, [roomId, onLeaveGame]);

  // Set up socket event listeners
  useEffect(() => {
    const handleGameState = (data) => {
      if (isCleaningUp.current) return;
      setGameState(data.game);
      // Only update playerColor if it's explicitly provided (not null)
      if (data.playerColor !== null && data.playerColor !== undefined) {
        setPlayerColor(data.playerColor);
      }
      setGameStatus(data.game.gameStatus);

      // Set ready state based on backend data
      if (playerColor && data.game?.players) {
        const isPlayerReady = playerColor === 'white' 
          ? data.game.players.white?.isReady 
          : data.game.players.black?.isReady;
        setIsReady(!!isPlayerReady);
      }

      if (data.game.timeControl) {
        setTimeLeft({
          white: data.game.timeControl.whiteTime,
          black: data.game.timeControl.blackTime
        });
      }

      // Check if both players are ready AND exist (check all identification methods)
      const hasWhitePlayer = data.game.players?.white?.userId || data.game.players?.white?.guestId || data.game.players?.white?.username;
      const hasBlackPlayer = data.game.players?.black?.userId || data.game.players?.black?.guestId || data.game.players?.black?.username;
      const whiteReady = data.game.players?.white?.isReady || false;
      const blackReady = data.game.players?.black?.isReady || false;
      setBothPlayersReady(hasWhitePlayer && hasBlackPlayer && whiteReady && blackReady);

      // Handle draw offer state
      if (data.game.drawOffer) {
        setDrawOffer(data.game.drawOffer);
        // Show dialog if we're the recipient of the draw offer
        const currentPlayer = data.playerColor === 'white' ? 'white' : 'black';
        if (data.game.drawOffer.from !== currentPlayer) {
          setShowDrawOfferDialog(true);
        }
      } else {
        setDrawOffer(null);
        setShowDrawOfferDialog(false);
      }

      setIsMyTurn(data.game.currentPlayer === data.playerColor);
      setConnectionStatus('connected');
    };

    const handleMoveMade = (data) => {
      setGameState(prev => ({
        ...prev,
        board: data.board,
        currentPlayer: data.currentPlayer,
        moves: [...(prev?.moves || []), data.move],
        gameStatus: data.gameStatus,
        result: data.result
      }));

      setSelectedSquare(null);
      setPossibleMoves([]);
      setCaptureMoves([]);
      setIsMyTurn(data.currentPlayer === playerColor);
      setIsInCheck(data.isCheck && data.currentPlayer === playerColor);
      
      // Track last move for highlighting
      if (data.move) {
        setLastMove(data.move);
      }

      // Store move time if we calculated it
      if (data.move && lastMoveTime) {
        data.move.moveTime = lastMoveTime;
        setLastMoveTime(null); // Reset for next move
      }

      if (data.gameStatus === 'finished') {
        setGameStatus('finished');
      }
    };

    const handlePromotionRequired = (data) => {
      setPromotionData(data);
    };

    const handleChatMessage = (message) => {
      setMessages(prev => [...prev, message]);
    };

    const handlePlayerJoined = (data) => {
      
      // Immediately add a system message
      setMessages(prev => [...prev, {
        username: 'System',
        message: `${data.username} joined the game`,
        isSystem: true,
        timestamp: new Date()
      }]);
      
      // No need to call loadGameState() - backend sends updated game_state via socket
    };

    const handlePlayerDisconnected = (data) => {
      // Add a system message about disconnection
      setMessages(prev => [...prev, {
        username: 'System',
        message: `${data.username} disconnected`,
        isSystem: true,
        timestamp: new Date()
      }]);
    };

    const handlePlayerLeft = (data) => {

      // Update game state if game ended
      if (data.gameStatus === 'finished') {
        setGameState(prev => ({
          ...prev,
          gameStatus: 'finished',
          result: data.result
        }));
        setGameStatus('finished');
      }

      // Add a system message about player leaving
      setMessages(prev => [...prev, {
        username: 'System',
        message: `${data.username} left the game`,
        isSystem: true,
        timestamp: new Date()
      }]);
    };

    const handleGameStarted = () => {
      setGameStatus('active');
      // Reload game state to ensure we have the latest data
      loadGameState();
    };

    const handleGameEnded = (data) => {
      setGameStatus('finished');
      setGameState(prev => ({
        ...prev,
        gameStatus: 'finished',
        result: data.result
      }));
    };

    const handleError = (error) => {
      // Handle password/auth errors by going back to lobby
      if (error.message?.includes('password') || error.message?.includes('Authentication required')) {
        showToast.error(error.message || 'Authentication error');
        setTimeout(() => {
          handleLeaveGame(); // Go back to lobby
        }, 2000);
        return;
      }

      // Handle room not found error
      if (error.message?.includes('not found') || error.message?.includes('room is full')) {
        showToast.error(error.message || 'Room error');
        setTimeout(() => {
          handleLeaveGame(); // Go back to lobby
        }, 2000);
        return;
      }

      // Only show errors for certain types, and only when it's the user's turn
      const currentIsMyTurn = gameState?.currentPlayer === playerColor;
      const shouldShowError = currentIsMyTurn && (
        error.message?.includes('Invalid move') ||
        error.message?.includes('Not your turn') ||
        error.message?.includes('Game not found') ||
        error.message?.includes('Game is not active') ||
        error.message?.includes('You are not a player') ||
        error.message?.includes('Failed to')
      );
      
      // For "Move would put your king in check" only show if it's actually the user's turn
      const isCheckError = error.message?.includes('Move would put your king in check');
      
      if (shouldShowError || (isCheckError && currentIsMyTurn)) {
        showToast.error(error.message || 'An error occurred');
      } else if (!isCheckError && 
          !error.message?.includes('Invalid move') &&
          !error.message?.includes('Not your turn')) {
        showToast.error(error.message || 'An error occurred');
      }
    };

    // Handle invalid move with visual feedback
    const handleInvalidMove = (data) => {
      // Set the piece position for animation
      setInvalidMovePiece(data.piece);
      
      // Clear the selection and possible moves
      setSelectedSquare(null);
      setPossibleMoves([]);
      setCaptureMoves([]);
      
      // Auto-clear the animation after 2 seconds
      setTimeout(() => {
        setInvalidMovePiece(null);
      }, 2000);
    };

    // Handle draw offer received
    const handleDrawOffered = (data) => {
      setDrawOffer(data);
      setShowDrawOfferDialog(true);
    };

    // Handle draw offer sent confirmation
    const handleDrawOfferSent = (data) => {
      setDrawOffer(data);
      // Show a temporary message that draw offer was sent
      setMessages(prev => [...prev, {
        id: Date.now(),
        username: 'System',
        message: 'Draw offer sent to opponent',
        timestamp: new Date(),
        type: 'system'
      }]);
    };

    // Handle draw offer declined
    const handleDrawDeclined = () => {
      setDrawOffer(null);
      setShowDrawOfferDialog(false);
      // Show a message that draw was declined
      setMessages(prev => [...prev, {
        id: Date.now(),
        username: 'System',
        message: 'Draw offer declined',
        timestamp: new Date(),
        type: 'system'
      }]);
    };

    // Handle room closed by host
    const handleRoomClosed = (data) => {
      console.log('Room closed by host:', data);
      
      // Set cleanup flag immediately
      isCleaningUp.current = true;
      
      // Clear current room from socket service
      socketService.clearCurrentRoom();
      
      // Navigate back to lobby immediately WITHOUT disconnecting socket
      onLeaveGame();
      
      // Show toast notification after navigation
      setTimeout(() => {
        showToast.error(data.message || 'The host has closed the room');
      }, 100);
    };

    // Handle being kicked from room
    const handleKickedFromRoom = (data) => {
      console.log('Kicked from room:', data);
      
      // Set cleanup flag immediately
      isCleaningUp.current = true;
      
      // Clear current room from socket service
      socketService.clearCurrentRoom();
      
      // Navigate back to lobby immediately
      onLeaveGame();
      
      // Show toast notification after navigation
      setTimeout(() => {
        showToast.error(data.message || 'You have been removed from the room');
      }, 100);
    };

    // Register event listeners
    socketService.on('game_state', handleGameState);
    socketService.on('move_made', handleMoveMade);
    socketService.on('promotion_required', handlePromotionRequired);
    socketService.on('chat_message', handleChatMessage);
    socketService.on('player_joined', handlePlayerJoined);
    socketService.on('player_disconnected', handlePlayerDisconnected);
    socketService.on('player_left', handlePlayerLeft);
    socketService.on('game_started', handleGameStarted);
    socketService.on('game_ended', handleGameEnded);
    socketService.on('error', handleError);
    socketService.on('invalid_move', handleInvalidMove);
    socketService.on('draw_offered', handleDrawOffered);
    socketService.on('draw_offer_sent', handleDrawOfferSent);
    socketService.on('draw_declined', handleDrawDeclined);
    socketService.on('room_closed', handleRoomClosed);
    socketService.on('kicked_from_room', handleKickedFromRoom);

    return () => {
      // Only remove listeners if not already cleaning up
      if (!isCleaningUp.current) {
        socketService.off('game_state', handleGameState);
        socketService.off('move_made', handleMoveMade);
        socketService.off('promotion_required', handlePromotionRequired);
        socketService.off('chat_message', handleChatMessage);
        socketService.off('player_joined', handlePlayerJoined);
        socketService.off('player_disconnected', handlePlayerDisconnected);
        socketService.off('player_left', handlePlayerLeft);
        socketService.off('game_started', handleGameStarted);
        socketService.off('game_ended', handleGameEnded);
        socketService.off('error', handleError);
        socketService.off('invalid_move', handleInvalidMove);
        socketService.off('draw_offered', handleDrawOffered);
        socketService.off('draw_offer_sent', handleDrawOfferSent);
        socketService.off('draw_declined', handleDrawDeclined);
        socketService.off('room_closed', handleRoomClosed);
        socketService.off('kicked_from_room', handleKickedFromRoom);
      }
    };
  }, [playerColor, roomId, loadGameState, gameState, gameStatus, lastMoveTime, handleLeaveGame, onLeaveGame]);

  // Join the game room - removed as it's now handled in connection effect
  // useEffect(() => {
  //   if (socketService.isSocketConnected() && roomId) {
  //     socketService.joinRoom(roomId, isSpectator);
  //   }
  // }, [roomId, isSpectator]);

  useEffect(() => {
    if (!isCleaningUp.current) {
      loadGameState();
    }
  }, [loadGameState]);

  // Removed auto-ready logic - users must manually click Ready
  // useEffect(() => {
  //   // Emit 'player_ready' if player is not ready and not a spectator
  //   console.log('Auto-ready useEffect triggered:', { 
  //     isSpectator, 
  //     roomId, 
  //     playerColor, 
  //     condition: !isSpectator && roomId && playerColor,
  //     socketConnected: socketService.socket?.connected 
  //   });
    
  //   if (!isSpectator && roomId && playerColor && socketService.socket?.connected) {
  //     console.log('Auto-emitting player_ready:', { roomId, playerColor, isSpectator });
  //     socketService.emit('player_ready', { roomId });
  //     setIsReady(true);
  //   } else if (!isSpectator && roomId && playerColor && !socketService.socket?.connected) {
  //     console.log('Socket not connected, delaying player_ready');
  //     // Retry after a short delay
  //     setTimeout(() => {
  //       if (socketService.socket?.connected) {
  //         console.log('Retrying auto-emit player_ready:', { roomId, playerColor });
  //         socketService.emit('player_ready', { roomId });
  //         setIsReady(true);
  //       }
  //     }, 1000);
  //   }
  // }, [isSpectator, roomId, playerColor]);

  // Timer effect
  useEffect(() => {
    if (gameStatus !== 'active' || !gameState) return;

    const interval = setInterval(() => {
      setTimeLeft(prev => {
        const newTime = { ...prev };
        if (gameState.currentPlayer === 'white') {
          newTime.white = Math.max(0, newTime.white - 1000);
          // Check for timeout
          if (newTime.white === 0 && prev.white > 0) {
            // White player timed out
            socketService.declareTimeout(roomId, 'white');
          }
        } else {
          newTime.black = Math.max(0, newTime.black - 1000);
          // Check for timeout
          if (newTime.black === 0 && prev.black > 0) {
            // Black player timed out
            socketService.declareTimeout(roomId, 'black');
          }
        }
        return newTime;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [gameStatus, gameState, roomId]);

  // Track turn start time for move timing
  useEffect(() => {
    if (isMyTurn && gameStatus === 'active') {
      setMoveStartTime(Date.now());
    }
  }, [isMyTurn, gameStatus]);

  // Emergency fallback to set playerColor if it's undefined but we have gameState
  useEffect(() => {
    if (!playerColor && gameState && (isGuest && guestData)) {
      // Try to match by guestId or username
      if (gameState.players?.white?.guestId === guestData.id || 
          gameState.players?.white?.username === guestData.username) {
        setPlayerColor('white');
      } else if (gameState.players?.black?.guestId === guestData.id || 
                gameState.players?.black?.username === guestData.username) {
        setPlayerColor('black');
      }
    }
  }, [playerColor, gameState, isGuest, guestData]);

  const handleSquareClick = useCallback((row, col) => {
    if (!isMyTurn || gameStatus !== 'active') {
      return;
    }

    const piece = gameState?.board?.[row]?.[col];

    // If no square is selected
    if (!selectedSquare) {
      if (piece && piece.color === playerColor) {
        setSelectedSquare({ row, col });
        // Calculate legal moves that don't leave king in check
        const movesWithTypes = getLegalMovesWithTypes(gameState.board, row, col, piece, gameState.castlingRights);
        const regularMoves = movesWithTypes.filter(move => !move.isCapture).map(move => [move.row, move.col]);
        const captures = movesWithTypes.filter(move => move.isCapture).map(move => [move.row, move.col]);
        setPossibleMoves(regularMoves);
        setCaptureMoves(captures);
      }
      return;
    }

    const { row: fromRow, col: fromCol } = selectedSquare;

    // If clicking the same square, deselect
    if (fromRow === row && fromCol === col) {
      setSelectedSquare(null);
      setPossibleMoves([]);
      setCaptureMoves([]);
      return;
    }

    // If clicking another piece of the same color, select it instead
    if (piece && piece.color === playerColor) {
      setSelectedSquare({ row, col });
      const movesWithTypes = getLegalMovesWithTypes(gameState.board, row, col, piece, gameState.castlingRights);
      const regularMoves = movesWithTypes.filter(move => !move.isCapture).map(move => [move.row, move.col]);
      const captures = movesWithTypes.filter(move => move.isCapture).map(move => [move.row, move.col]);
      setPossibleMoves(regularMoves);
      setCaptureMoves(captures);
      return;
    }

    // Calculate move time
    const moveTime = moveStartTime ? Date.now() - moveStartTime : 0;
    setLastMoveTime(moveTime);

    // Try to make a move (let backend handle promotion validation)
    socketService.makeMove(roomId, { row: fromRow, col: fromCol }, { row, col }, moveStartTime);
  }, [isMyTurn, gameStatus, gameState, selectedSquare, playerColor, roomId, moveStartTime]);

  const handleCloseRoom = () => {
    // Check if socket is connected
    if (!socketService.isSocketConnected()) {
      showToast.error('Cannot close room - not connected to server');
      return;
    }
    
    // Set cleanup flag to prevent any further state updates
    isCleaningUp.current = true;
    
    // Emit close_room event to backend
    const socket = socketService.getSocket();
    socket.emit('close_room', { roomId });
    
    // Clear current room immediately
    socketService.clearCurrentRoom();
    
    // Navigate to lobby immediately
    onLeaveGame();
  };

  const handleKickPlayer = (color) => {
    const playerToKick = gameState?.players?.[color];
    if (playerToKick && playerToKick.username) {
      setAlertConfig({
        isOpen: true,
        title: 'Remove Player',
        message: `Are you sure you want to remove ${playerToKick.username} from the room?`,
        type: 'warning',
        onConfirm: () => {
          socketService.emit('kick_player', { roomId, playerColor: color });
          setAlertConfig(prev => ({ ...prev, isOpen: false }));
        },
        showCancel: true
      });
    }
  };

  // Get current user's username
  const getCurrentUsername = useCallback(() => {
    if (isGuest && guestData) {
      return guestData.username;
    }
    
    if (gameState && playerColor) {
      // Get the username of the current player based on their color
      return gameState.players?.[playerColor]?.username;
    }
    
    return null;
  }, [isGuest, guestData, gameState, playerColor]);

  // Check if current user is the host (white player/creator)
  const isHost = useCallback(() => {
    if (!gameState || !gameState.players || !gameState.players.white) {
      return false;
    }

    const whitePlayer = gameState.players.white;
    
    // Check if we're the white player
    if (isGuest && guestData) {
      return whitePlayer.guestId === guestData.id || whitePlayer.username === guestData.username;
    }
    
    return playerColor === 'white';
  }, [gameState, playerColor, isGuest, guestData]);

  const handlePlayerReady = () => {
    socketService.playerReady(roomId);
    setIsReady(true);
  };

  const handleResign = () => {
    setAlertConfig({
      isOpen: true,
      title: 'Resign Game',
      message: 'Are you sure you want to resign?',
      type: 'warning',
      onConfirm: () => {
        socketService.resign(roomId);
        setAlertConfig(prev => ({ ...prev, isOpen: false }));
      },
      showCancel: true
    });
  };

  const handleOfferDraw = () => {
    socketService.emit('offer_draw', { roomId });
  };

  const handleRespondToDraw = (accept) => {
    socketService.emit('respond_draw', { roomId, accept });
    setShowDrawOfferDialog(false);
    setDrawOffer(null);
  };

  const handleSendMessage = (message) => {
    socketService.sendMessage(roomId, message);
  };

  const handlePromotionSelect = (promotion) => {
    if (promotionData) {
      socketService.promotePawn(roomId, promotionData.from, promotionData.to, promotion);
      setPromotionData(null);
    }
  };

  const handlePromotionCancel = () => {
    setPromotionData(null);
  };

  if (!gameState) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-gray-50 dark:bg-gray-900">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600 dark:text-gray-400">Loading game...</p>
        </div>
      </div>
    );
  }

  // Determine which view to show
  const showLobby = gameStatus === 'waiting' && !bothPlayersReady;
  const showGame = (gameStatus === 'active' || (gameStatus === 'waiting' && bothPlayersReady));
  const showResults = gameStatus === 'finished';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 transition-colors duration-200 overflow-hidden">
      <CustomAlert
        isOpen={alertConfig.isOpen}
        onClose={() => setAlertConfig(prev => ({ ...prev, isOpen: false }))}
        title={alertConfig.title}
        message={alertConfig.message}
        onConfirm={alertConfig.onConfirm}
        type={alertConfig.type}
        showCancel={alertConfig.showCancel}
      />
      
      {showLobby && (
        <RoomLobby
          roomId={roomId}
          gameState={gameState}
          playerColor={playerColor}
          isReady={isReady}
          isHost={isHost()}
          connectionStatus={connectionStatus}
          onPlayerReady={handlePlayerReady}
          onKickPlayer={handleKickPlayer}
          onCloseRoom={handleCloseRoom}
          onLeaveGame={handleLeaveGame}
        />
      )}

      {showGame && (
        <GameBoard
          gameState={gameState}
          playerColor={playerColor}
          selectedSquare={selectedSquare}
          possibleMoves={possibleMoves}
          captureMoves={captureMoves}
          isMyTurn={isMyTurn}
          timeLeft={timeLeft}
          capturedPieces={capturedPieces}
          lastMove={lastMove}
          invalidMovePiece={invalidMovePiece}
          isInCheck={isInCheck}
          promotionData={promotionData}
          drawOffer={drawOffer}
          showDrawOfferDialog={showDrawOfferDialog}
          messages={messages}
          currentUsername={getCurrentUsername()}
          onSquareClick={handleSquareClick}
          onPromotionSelect={handlePromotionSelect}
          onPromotionCancel={handlePromotionCancel}
          onOfferDraw={handleOfferDraw}
          onRespondToDraw={handleRespondToDraw}
          onResign={handleResign}
          onSendMessage={handleSendMessage}
        />
      )}

      {showResults && (
        <Results
          gameState={gameState}
          playerColor={playerColor}
          currentUsername={getCurrentUsername()}
          onPlayAgain={() => {
            // Navigate back to game lobby (you can implement this)
            window.location.href = '/game-lobby';
          }}
          onLeaveGame={handleLeaveGame}
        />
      )}
    </div>
  );
};

export default MultiplayerChessBoard;
