const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { auth } = require('../middleware/auth');

// Get top players rankings
router.get('/rankings', async (req, res) => {
  try {
    // Get top 50 players by rating
    const topPlayers = await User.find()
      .select('username stats.rating stats.gamesPlayed stats.gamesWon stats.gamesLost stats.gamesDrawn')
      .sort({ 'stats.rating': -1 })
      .limit(50)
      .lean();

    const rankings = topPlayers.map(player => ({
      _id: player._id,
      username: player.username,
      stats: {
        rating: player.stats?.rating || 1200,
        gamesPlayed: player.stats?.gamesPlayed || 0,
        gamesWon: player.stats?.gamesWon || 0,
        gamesLost: player.stats?.gamesLost || 0,
        gamesDrawn: player.stats?.gamesDrawn || 0
      }
    }));

    // If user is authenticated, get their stats too
    let currentUser = null;
    if (req.user) {
      const user = await User.findById(req.user.userId)
        .select('username stats.rating stats.gamesPlayed stats.gamesWon stats.gamesLost stats.gamesDrawn')
        .lean();
      
      if (user) {
        currentUser = {
          _id: user._id,
          username: user.username,
          stats: {
            rating: user.stats?.rating || 1200,
            gamesPlayed: user.stats?.gamesPlayed || 0,
            gamesWon: user.stats?.gamesWon || 0,
            gamesLost: user.stats?.gamesLost || 0,
            gamesDrawn: user.stats?.gamesDrawn || 0
          },
          // Calculate rank
          rank: await User.countDocuments({ 'stats.rating': { $gt: user.stats?.rating || 1200 } }) + 1
        };
      }
    }

    res.json({
      rankings,
      currentUser
    });
  } catch (error) {
    console.error('Get rankings error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get user profile with stats
router.get('/profile/:username', async (req, res) => {
  try {
    const user = await User.findOne({ username: req.params.username })
      .select('username stats profile createdAt')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const rank = await User.countDocuments({ 'stats.rating': { $gt: user.stats?.rating || 1200 } }) + 1;

    res.json({
      username: user.username,
      stats: user.stats,
      profile: user.profile,
      createdAt: user.createdAt,
      rank
    });
  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
