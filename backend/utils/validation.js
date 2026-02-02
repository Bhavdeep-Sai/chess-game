/**
 * Input Validation and Sanitization Utilities
 * Provides security-focused validation for all user inputs
 */

const validator = require('validator');

/**
 * Sanitize and validate game name
 * @param {string} name - Game name to validate
 * @returns {string|null} - Sanitized name or null if invalid
 */
const validateGameName = (name) => {
  if (!name || typeof name !== 'string') return null;
  
  // Trim and limit length
  const sanitized = validator.trim(name).substring(0, 100);
  
  // Remove potentially dangerous characters but allow spaces and common punctuation
  const cleaned = sanitized.replace(/[<>{}[\]\\\/]/g, '');
  
  if (cleaned.length < 1 || cleaned.length > 100) {
    return null;
  }
  
  return validator.escape(cleaned);
};

/**
 * Sanitize and validate chat message
 * @param {string} message - Chat message to validate
 * @returns {string|null} - Sanitized message or null if invalid
 */
const validateChatMessage = (message) => {
  if (!message || typeof message !== 'string') return null;
  
  // Trim and limit length
  const sanitized = validator.trim(message).substring(0, 500);
  
  if (sanitized.length < 1 || sanitized.length > 500) {
    return null;
  }
  
  // Escape HTML but preserve newlines
  return validator.escape(sanitized);
};

/**
 * Validate room password
 * @param {string} password - Password to validate
 * @returns {boolean} - True if valid
 */
const validateRoomPassword = (password) => {
  if (!password || typeof password !== 'string') return false;
  
  const trimmed = validator.trim(password);
  return trimmed.length >= 4 && trimmed.length <= 50;
};

/**
 * Validate room ID format
 * @param {string} roomId - Room ID to validate
 * @returns {boolean} - True if valid format
 */
const validateRoomId = (roomId) => {
  if (!roomId || typeof roomId !== 'string') return false;
  
  // Room IDs should be 8 character hex strings (uppercase)
  return /^[A-F0-9]{8}$/.test(roomId);
};

/**
 * Validate time control settings
 * @param {object} timeControl - Time control object
 * @returns {boolean} - True if valid
 */
const validateTimeControl = (timeControl) => {
  if (!timeControl || typeof timeControl !== 'object') return false;
  
  const { initialTime, increment } = timeControl;
  
  // Initial time: 30 seconds to 3 hours (in milliseconds)
  if (!Number.isInteger(initialTime) || initialTime < 30000 || initialTime > 10800000) {
    return false;
  }
  
  // Increment: 0 to 60 seconds (in milliseconds)
  if (!Number.isInteger(increment) || increment < 0 || increment > 60000) {
    return false;
  }
  
  return true;
};

/**
 * Validate chess move positions
 * @param {object} from - From position {row, col}
 * @param {object} to - To position {row, col}
 * @returns {boolean} - True if valid
 */
const validateMovePositions = (from, to) => {
  if (!from || !to || typeof from !== 'object' || typeof to !== 'object') {
    return false;
  }
  
  const { row: fromRow, col: fromCol } = from;
  const { row: toRow, col: toCol } = to;
  
  // All values must be integers between 0 and 7
  const isValidCoord = (val) => Number.isInteger(val) && val >= 0 && val <= 7;
  
  return isValidCoord(fromRow) && isValidCoord(fromCol) && 
         isValidCoord(toRow) && isValidCoord(toCol);
};

/**
 * Validate promotion piece type
 * @param {string} promotion - Promotion piece type
 * @returns {boolean} - True if valid
 */
const validatePromotion = (promotion) => {
  const validPromotions = ['queen', 'rook', 'bishop', 'knight'];
  return validPromotions.includes(promotion);
};

/**
 * Sanitize user profile data
 * @param {object} profile - Profile data
 * @returns {object} - Sanitized profile
 */
const sanitizeProfile = (profile) => {
  if (!profile || typeof profile !== 'object') return {};
  
  const sanitized = {};
  
  if (profile.firstName) {
    sanitized.firstName = validator.escape(validator.trim(profile.firstName).substring(0, 50));
  }
  
  if (profile.lastName) {
    sanitized.lastName = validator.escape(validator.trim(profile.lastName).substring(0, 50));
  }
  
  if (profile.country) {
    sanitized.country = validator.escape(validator.trim(profile.country).substring(0, 50));
  }
  
  if (profile.bio) {
    sanitized.bio = validator.escape(validator.trim(profile.bio).substring(0, 500));
  }
  
  return sanitized;
};

/**
 * Rate limiting check (simple in-memory implementation)
 * For production, use Redis
 */
const rateLimitStore = new Map();

const checkRateLimit = (identifier, maxRequests = 10, windowMs = 60000) => {
  const now = Date.now();
  const key = `${identifier}`;
  
  if (!rateLimitStore.has(key)) {
    rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
    return true;
  }
  
  const data = rateLimitStore.get(key);
  
  if (now > data.resetTime) {
    // Window expired, reset
    rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
    return true;
  }
  
  if (data.count >= maxRequests) {
    return false; // Rate limit exceeded
  }
  
  data.count++;
  return true;
};

// Cleanup old rate limit entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, data] of rateLimitStore.entries()) {
    if (now > data.resetTime) {
      rateLimitStore.delete(key);
    }
  }
}, 60000); // Cleanup every minute

module.exports = {
  validateGameName,
  validateChatMessage,
  validateRoomPassword,
  validateRoomId,
  validateTimeControl,
  validateMovePositions,
  validatePromotion,
  sanitizeProfile,
  checkRateLimit
};
