const mongoose = require('mongoose');

/**
 * Player Identification Rules:
 * - Authenticated users: Identified by userId (MongoDB ObjectId)
 * - Guest users: Identified by guestId (generated string)
 * - Both types have username for display
 * 
 * Player Slot Rules:
 * - A slot is OCCUPIED if userId OR guestId is set
 * - A slot is EMPTY if both userId AND guestId are null
 * - Username alone does NOT occupy a slot (for display only)
 */

const gameSchema = new mongoose.Schema({
  roomId: {
    type: String,
    required: true,
    unique: true
  },
  name: {
    type: String,
    default: null,
    maxlength: 100
  },
  players: {
    white: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
      },
      username: {
        type: String,
        default: null
      },
      isGuest: {
        type: Boolean,
        default: false
      },
      guestId: {
        type: String,
        default: null
      },
      socketId: {
        type: String,
        default: null
      },
      isReady: {
        type: Boolean,
        default: false
      }
    },
    black: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
      },
      username: {
        type: String,
        default: null
      },
      isGuest: {
        type: Boolean,
        default: false
      },
      guestId: {
        type: String,
        default: null
      },
      socketId: {
        type: String,
        default: null
      },
      isReady: {
        type: Boolean,
        default: false
      }
    }
  },
  board: {
    type: [[Object]], // 8x8 array of pieces
    default: null
  },
  currentPlayer: {
    type: String,
    enum: ['white', 'black'],
    default: 'white'
  },
  gameStatus: {
    type: String,
    enum: ['waiting', 'active', 'paused', 'finished'],
    default: 'waiting'
  },
  castlingRights: {
    white: {
      kingside: {
        type: Boolean,
        default: true
      },
      queenside: {
        type: Boolean,
        default: true
      }
    },
    black: {
      kingside: {
        type: Boolean,
        default: true
      },
      queenside: {
        type: Boolean,
        default: true
      }
    }
  },
  result: {
    winner: {
      type: String,
      enum: ['white', 'black', 'draw'],
      default: null
    },
    reason: {
      type: String,
      enum: ['checkmate', 'resignation', 'timeout', 'draw', 'stalemate', 'draw_agreed', 'abandoned'],
      default: null
    }
  },
  moves: [{
    from: {
      row: Number,
      col: Number
    },
    to: {
      row: Number,
      col: Number
    },
    piece: Object,
    captured: Object,
    notation: String,
    moveTime: {
      type: Number,
      default: 0
    },
    timestamp: {
      type: Date,
      default: Date.now
    }
  }],
  timeControl: {
    initialTime: {
      type: Number,
      default: 600000 // 10 minutes in milliseconds
    },
    increment: {
      type: Number,
      default: 0
    },
    whiteTime: Number,
    blackTime: Number
  },
  settings: {
    isPrivate: {
      type: Boolean,
      default: false
    },
    password: {
      type: String,
      default: null,
      maxlength: 50
    },
    autoStart: {
      type: Boolean,
      default: false
    }
  },
  roomType: {
    type: String,
    enum: ['public', 'private'],
    default: 'public'
  },
  chat: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    username: String,
    message: String,
    timestamp: {
      type: Date,
      default: Date.now
    },
    isSystem: {
      type: Boolean,
      default: false
    }
  }],
  drawOffer: {
    from: {
      type: String,
      enum: ['white', 'black'],
      default: null
    },
    timestamp: {
      type: Date,
      default: null
    }
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  startedAt: Date,
  endedAt: Date
}, {
  timestamps: true
});

// Indexes for performance
gameSchema.index({ 'players.white.userId': 1 });
gameSchema.index({ 'players.black.userId': 1 });
gameSchema.index({ 'players.white.guestId': 1 });
gameSchema.index({ 'players.black.guestId': 1 });
gameSchema.index({ gameStatus: 1, 'settings.isPrivate': 1 });
gameSchema.index({ createdAt: -1 });
gameSchema.index({ roomId: 1 }, { unique: true });

// ============================================================================
// VALIDATION METHODS
// ============================================================================

/**
 * Check if a player slot is occupied
 * A slot is occupied if userId OR guestId is set
 */
gameSchema.methods.isSlotOccupied = function(color) {
  const player = this.players[color];
  return !!(player.userId || player.guestId);
};

/**
 * Check if a player slot is empty
 * A slot is empty if both userId AND guestId are null
 */
gameSchema.methods.isSlotEmpty = function(color) {
  const player = this.players[color];
  return !player.userId && !player.guestId;
};

/**
 * Get player identifier (userId or guestId as string)
 */
gameSchema.methods.getPlayerIdentifier = function(color) {
  const player = this.players[color];
  if (player.userId) {
    return `user:${player.userId._id ? player.userId._id.toString() : player.userId.toString()}`;
  }
  if (player.guestId) {
    return `guest:${player.guestId}`;
  }
  return null;
};

/**
 * Check if user/guest is already in ANY slot
 */
gameSchema.methods.isPlayerInGame = function(userId, guestId) {
  if (userId) {
    const userIdStr = userId.toString();
    const whiteUserId = this.players.white.userId?._id ? 
      this.players.white.userId._id.toString() : 
      this.players.white.userId?.toString();
    const blackUserId = this.players.black.userId?._id ? 
      this.players.black.userId._id.toString() : 
      this.players.black.userId?.toString();
    
    return (whiteUserId === userIdStr) || (blackUserId === userIdStr);
  }
  
  if (guestId) {
    return (this.players.white.guestId === guestId) || (this.players.black.guestId === guestId);
  }
  
  return false;
};

/**
 * Get player color by userId or guestId
 * Returns 'white', 'black', or null
 */
gameSchema.methods.getPlayerColor = function(userId, guestId) {
  if (userId) {
    const userIdStr = userId.toString();
    const whiteUserId = this.players.white.userId?._id ? 
      this.players.white.userId._id.toString() : 
      this.players.white.userId?.toString();
    const blackUserId = this.players.black.userId?._id ? 
      this.players.black.userId._id.toString() : 
      this.players.black.userId?.toString();

    if (whiteUserId === userIdStr) return 'white';
    if (blackUserId === userIdStr) return 'black';
  }
  
  if (guestId) {
    if (this.players.white.guestId === guestId) return 'white';
    if (this.players.black.guestId === guestId) return 'black';
  }
  
  return null;
};

// Pre-save validation to prevent same user in both slots
gameSchema.pre('save', function(next) {
  // Validate that same user isn't in both slots
  const whiteId = this.getPlayerIdentifier('white');
  const blackId = this.getPlayerIdentifier('black');
  
  if (whiteId && blackId && whiteId === blackId) {
    return next(new Error('Same user cannot be in both player slots'));
  }
  
  // Validate password logic
  if (this.settings.password && !this.settings.isPrivate) {
    // Password requires private room
    this.settings.isPrivate = true;
  }
  
  // Validate player data consistency
  if (this.players.white.userId && this.players.white.guestId) {
    return next(new Error('Player cannot have both userId and guestId'));
  }
  if (this.players.black.userId && this.players.black.guestId) {
    return next(new Error('Player cannot have both userId and guestId'));
  }
  
  // Ensure isGuest flag matches the identification method
  if (this.players.white.userId) {
    this.players.white.isGuest = false;
    this.players.white.guestId = null;
  } else if (this.players.white.guestId) {
    this.players.white.isGuest = true;
    this.players.white.userId = null;
  }
  
  if (this.players.black.userId) {
    this.players.black.isGuest = false;
    this.players.black.guestId = null;
  } else if (this.players.black.guestId) {
    this.players.black.isGuest = true;
    this.players.black.userId = null;
  }
  
  next();
});

// ============================================================================
// GAME STATE METHODS
// ============================================================================

// Method to get game state for client
gameSchema.methods.getGameState = function() {
  return {
    roomId: this.roomId,
    players: this.players,
    board: this.board,
    currentPlayer: this.currentPlayer,
    gameStatus: this.gameStatus,
    result: this.result,
    moves: this.moves,
    timeControl: this.timeControl,
    settings: {
      isPrivate: this.settings.isPrivate,
      hasPassword: !!this.settings.password,
      autoStart: this.settings.autoStart
    },
    moveCount: this.moves.length,
    castlingRights: this.castlingRights
  };
};

// Method to add a move
gameSchema.methods.addMove = function(move) {
  this.moves.push(move);
  this.currentPlayer = this.currentPlayer === 'white' ? 'black' : 'white';
};

// Method to handle timeout
gameSchema.methods.declareTimeout = function(losingColor) {
  this.gameStatus = 'finished';
  this.result.winner = losingColor === 'white' ? 'black' : 'white';
  this.result.reason = 'timeout';
  return this.save();
};

// Legacy method for compatibility - use getPlayerColor instead
gameSchema.methods.isPlayer = function(userId, guestId) {
  return this.isPlayerInGame(userId, guestId);
};

// Legacy method with fallback - kept for backwards compatibility
gameSchema.methods.getPlayerColorWithFallback = function(userId, guestId, username) {
  // Use the primary method
  return this.getPlayerColor(userId, guestId);
};

// Indexes for performance
gameSchema.index({ 'players.white.isGuest': 1, gameStatus: 1, createdAt: 1 });
gameSchema.index({ 'players.black.isGuest': 1, gameStatus: 1, createdAt: 1 });

module.exports = mongoose.model('Game', gameSchema);
