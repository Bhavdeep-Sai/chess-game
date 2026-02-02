/**
 * Centralized Logging Service
 * Provides structured logging with levels and production-safe output
 */

const LOG_LEVELS = {
  ERROR: 0,
  WARN: 1,
  INFO: 2,
  DEBUG: 3
};

class Logger {
  constructor() {
    this.level = process.env.LOG_LEVEL || 'INFO';
    this.isProduction = process.env.NODE_ENV === 'production';
  }

  /**
   * Get numeric log level
   */
  getLevelValue(level) {
    return LOG_LEVELS[level.toUpperCase()] ?? LOG_LEVELS.INFO;
  }

  /**
   * Check if message should be logged based on level
   */
  shouldLog(messageLevel) {
    const currentLevel = this.getLevelValue(this.level);
    const msgLevel = this.getLevelValue(messageLevel);
    return msgLevel <= currentLevel;
  }

  /**
   * Format log message
   */
  formatMessage(level, message, meta = {}) {
    const timestamp = new Date().toISOString();
    
    if (this.isProduction) {
      // JSON format for production (easier to parse by log aggregators)
      return JSON.stringify({
        timestamp,
        level,
        message,
        ...meta
      });
    }
    
    // Human-readable format for development
    const metaStr = Object.keys(meta).length > 0 ? ` | ${JSON.stringify(meta)}` : '';
    return `[${timestamp}] ${level.toUpperCase().padEnd(5)} | ${message}${metaStr}`;
  }

  /**
   * Sanitize data for logging (remove sensitive information)
   */
  sanitize(data) {
    if (!data || typeof data !== 'object') return data;
    
    const sanitized = { ...data };
    const sensitiveKeys = ['password', 'token', 'secret', 'jwt', 'auth'];
    
    for (const key of Object.keys(sanitized)) {
      if (sensitiveKeys.some(sk => key.toLowerCase().includes(sk))) {
        sanitized[key] = '[REDACTED]';
      }
    }
    
    return sanitized;
  }

  /**
   * Error level logging
   */
  error(message, error = null, meta = {}) {
    if (!this.shouldLog('ERROR')) return;
    
    const errorMeta = error ? {
      error: {
        message: error.message,
        stack: this.isProduction ? undefined : error.stack,
        code: error.code
      }
    } : {};
    
    console.error(this.formatMessage('ERROR', message, { ...this.sanitize(meta), ...errorMeta }));
  }

  /**
   * Warning level logging
   */
  warn(message, meta = {}) {
    if (!this.shouldLog('WARN')) return;
    console.warn(this.formatMessage('WARN', message, this.sanitize(meta)));
  }

  /**
   * Info level logging
   */
  info(message, meta = {}) {
    if (!this.shouldLog('INFO')) return;
    console.log(this.formatMessage('INFO', message, this.sanitize(meta)));
  }

  /**
   * Debug level logging (only in development)
   */
  debug(message, meta = {}) {
    if (!this.shouldLog('DEBUG')) return;
    if (this.isProduction) return; // Never log debug in production
    console.log(this.formatMessage('DEBUG', message, this.sanitize(meta)));
  }

  /**
   * Log socket connection events
   */
  socketConnect(socketId, username, isGuest) {
    this.info('Socket connected', {
      socketId,
      username,
      type: isGuest ? 'guest' : 'user'
    });
  }

  /**
   * Log socket disconnection events
   */
  socketDisconnect(socketId, username, reason) {
    this.info('Socket disconnected', {
      socketId,
      username,
      reason
    });
  }

  /**
   * Log game events
   */
  gameEvent(event, roomId, meta = {}) {
    this.info(`Game event: ${event}`, {
      roomId,
      ...meta
    });
  }

  /**
   * Log authentication events
   */
  authEvent(event, username, meta = {}) {
    this.info(`Auth event: ${event}`, {
      username,
      ...meta
    });
  }

  /**
   * Log security events (always logged, even in production)
   */
  security(message, meta = {}) {
    console.warn(this.formatMessage('SECURITY', message, this.sanitize(meta)));
  }
}

// Create singleton instance
const logger = new Logger();

module.exports = logger;
