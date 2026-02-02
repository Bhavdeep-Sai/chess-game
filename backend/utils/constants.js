/**
 * Application-wide Constants
 * Centralized configuration values to avoid magic numbers
 */

module.exports = {
  // Timeout values (in milliseconds)
  TIMEOUTS: {
    AUTH_DELAY: 500, // Wait for socket authentication
    RECONNECT_GRACE: 60000, // 1 minute grace period before cleanup
    ROOM_CLEANUP: 300000, // 5 minutes inactivity before room cleanup
    SOCKET_PING: 25000, // 25 seconds ping interval
    DISCONNECT_TIMEOUT: 30000 // 30 seconds before considering disconnected
  },

  // Input validation limits
  LIMITS: {
    GAME_NAME_MIN: 1,
    GAME_NAME_MAX: 100,
    CHAT_MESSAGE_MIN: 1,
    CHAT_MESSAGE_MAX: 500,
    ROOM_PASSWORD_MIN: 4,
    ROOM_PASSWORD_MAX: 50,
    USERNAME_MIN: 3,
    USERNAME_MAX: 20,
    PROFILE_BIO_MAX: 500,
    PROFILE_NAME_MAX: 50,
    MAX_GAMES_PER_USER: 10,
    MAX_MOVE_HISTORY: 500 // Maximum moves to store per game
  },

  // Chess rating system (ELO)
  RATING: {
    INITIAL: 1200,
    MIN: 100,
    MAX: 3000,
    K_FACTOR: 32 // How much rating changes per game
  },

  // Time control bounds (in milliseconds)
  TIME_CONTROL: {
    MIN_INITIAL: 30000, // 30 seconds minimum
    MAX_INITIAL: 10800000, // 3 hours maximum
    MIN_INCREMENT: 0,
    MAX_INCREMENT: 60000 // 60 seconds maximum increment
  },

  // Chess rules
  CHESS_RULES: {
    FIFTY_MOVE_LIMIT: 100, // 50 moves = 100 half-moves
    THREEFOLD_REPETITION: 3, // Draw after 3 identical positions
    BOARD_SIZE: 8
  },

  // Socket event rate limits (per minute)
  RATE_LIMITS: {
    MAKE_MOVE: 30, // 30 moves per minute max
    SEND_MESSAGE: 10, // 10 chat messages per minute
    CREATE_ROOM: 5, // 5 room creations per minute
    JOIN_ROOM: 20, // 20 join attempts per minute
    PLAYER_READY: 10 // 10 ready toggles per minute
  },

  // Game status types
  GAME_STATUS: {
    WAITING: 'waiting',
    ACTIVE: 'active',
    PAUSED: 'paused',
    FINISHED: 'finished'
  },

  // Result reasons
  RESULT_REASONS: {
    CHECKMATE: 'checkmate',
    RESIGNATION: 'resignation',
    TIMEOUT: 'timeout',
    DRAW: 'draw',
    STALEMATE: 'stalemate',
    DRAW_AGREED: 'draw_agreed',
    ABANDONED: 'abandoned',
    FIFTY_MOVE: 'fifty_move_rule',
    THREEFOLD: 'threefold_repetition',
    INSUFFICIENT_MATERIAL: 'insufficient_material'
  },

  // Colors
  COLORS: {
    WHITE: 'white',
    BLACK: 'black'
  },

  // Piece types
  PIECES: {
    PAWN: 'pawn',
    ROOK: 'rook',
    KNIGHT: 'knight',
    BISHOP: 'bishop',
    QUEEN: 'queen',
    KING: 'king'
  },

  // Database pagination
  PAGINATION: {
    DEFAULT_PAGE_SIZE: 20,
    MAX_PAGE_SIZE: 100,
    LOBBY_LIMIT: 20,
    MOVE_HISTORY_LIMIT: 50
  }
};
