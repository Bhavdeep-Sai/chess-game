const Game = require('../models/Game');

/**
 * Room Manager - Handles room lifecycle and cleanup
 * 
 * Responsibilities:
 * - Track active rooms and their activity
 * - Cleanup inactive/abandoned rooms
 * - Validate room operations
 */
class RoomManager {
  constructor() {
    this.rooms = new Map(); // roomId -> { lastActivity, playerCount }
    this.cleanupInterval = null;
    this.INACTIVE_TIMEOUT = 30 * 60 * 1000; // 30 minutes for active games
    this.WAITING_TIMEOUT = 10 * 60 * 1000; // 10 minutes for waiting rooms
  }

  init() {
    // Start cleanup interval
    this.cleanupInterval = setInterval(() => {
      this.cleanupInactiveRooms();
    }, 5 * 60 * 1000); // Check every 5 minutes

    console.log('✅ Room manager initialized');
  }

  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    console.log('Room manager destroyed');
  }

  /**
   * Track room activity - call this on every room interaction
   */
  updateRoomActivity(roomId) {
    const existing = this.rooms.get(roomId);
    this.rooms.set(roomId, {
      lastActivity: Date.now(),
      roomId,
      playerCount: existing?.playerCount || 0
    });
  }

  /**
   * Update player count for a room
   */
  updatePlayerCount(roomId, count) {
    const existing = this.rooms.get(roomId) || { lastActivity: Date.now(), roomId };
    this.rooms.set(roomId, {
      ...existing,
      playerCount: count
    });
  }

  /**
   * Remove room from tracking
   */
  removeRoom(roomId) {
    this.rooms.delete(roomId);
    console.log(`🗑️ Room ${roomId} removed from tracking`);
  }

  /**
   * Check if room exists in tracking
   */
  hasRoom(roomId) {
    return this.rooms.has(roomId);
  }

  /**
   * Get room info
   */
  getRoomInfo(roomId) {
    return this.rooms.get(roomId);
  }

  /**
   * Cleanup inactive rooms - runs periodically
   */
  async cleanupInactiveRooms() {
    try {
      console.log('🧹 Starting room cleanup...');
      const now = Date.now();
      let cleanedCount = 0;
      
      // Get all games from database that could be cleaned
      const games = await Game.find({
        gameStatus: { $in: ['waiting', 'active'] }
      });

      for (const game of games) {
        const roomData = this.rooms.get(game.roomId);
        const lastActivity = roomData ? roomData.lastActivity : game.updatedAt.getTime();
        const timeSinceActivity = now - lastActivity;
        
        const shouldCleanup = 
          (game.gameStatus === 'waiting' && timeSinceActivity > this.WAITING_TIMEOUT) ||
          (game.gameStatus === 'active' && timeSinceActivity > this.INACTIVE_TIMEOUT);

        if (shouldCleanup) {
          console.log(`🧹 Cleaning up inactive room: ${game.roomId} (status: ${game.gameStatus}, inactive: ${Math.round(timeSinceActivity / 60000)}m)`);
          
          if (game.gameStatus === 'waiting') {
            // Delete waiting rooms that are inactive
            await Game.deleteOne({ _id: game._id });
          } else if (game.gameStatus === 'active') {
            // Mark active games as abandoned
            game.gameStatus = 'finished';
            game.endedAt = new Date();
            game.result = {
              winner: null,
              reason: 'abandoned'
            };
            
            game.chat.push({
              username: 'System',
              message: 'Game ended due to inactivity.',
              isSystem: true,
              timestamp: new Date()
            });
            
            await game.save();
          }
          
          this.removeRoom(game.roomId);
          cleanedCount++;
        }
      }

      // Cleanup orphaned rooms (in memory but not in database)
      for (const [roomId, roomData] of this.rooms.entries()) {
        const gameExists = games.some(g => g.roomId === roomId);
        if (!gameExists) {
          console.log(`🗑️ Removing orphaned room from memory: ${roomId}`);
          this.removeRoom(roomId);
          cleanedCount++;
        }
      }

      if (cleanedCount > 0) {
        console.log(`✅ Room cleanup completed - cleaned ${cleanedCount} rooms`);
      } else {
        console.log('✅ Room cleanup completed - no rooms to clean');
      }
    } catch (error) {
      console.error('❌ Room cleanup error:', error);
    }
  }

  /**
   * Get room statistics
   */
  getRoomStats() {
    return {
      trackedRooms: this.rooms.size,
      rooms: Array.from(this.rooms.values())
    };
  }

  /**
   * Force cleanup of specific room
   */
  async forceCleanupRoom(roomId) {
    try {
      const game = await Game.findOne({ roomId });
      if (game) {
        if (game.gameStatus === 'waiting') {
          await Game.deleteOne({ roomId });
          console.log(`🗑️ Deleted waiting room: ${roomId}`);
        } else {
          game.gameStatus = 'finished';
          game.endedAt = new Date();
          game.result = {
            winner: null,
            reason: 'abandoned'
          };
          await game.save();
          console.log(`🗑️ Marked room as abandoned: ${roomId}`);
        }
      }
      this.removeRoom(roomId);
    } catch (error) {
      console.error(`❌ Error force cleaning room ${roomId}:`, error);
    }
  }
}

// Create singleton instance
const roomManager = new RoomManager();

module.exports = roomManager;
