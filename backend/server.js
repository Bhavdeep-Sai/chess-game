require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');

// Import routes
const authRoutes = require('./routes/auth');
const gameRoutes = require('./routes/games');
const userRoutes = require('./routes/users');

// Import socket handlers
const { socketAuth, handleConnection } = require('./socket/gameHandlers');
const roomManager = require('./utils/roomManager');

// Create Express app
const app = express();
const server = http.createServer(app);

// Setup Socket.io with CORS
const io = socketIo(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST"],
    credentials: true
  }
});

// =========================
// MongoDB Connection with Resilience
// =========================
mongoose.set('strictQuery', true);

mongoose.connect(process.env.MONGODB_URI)
.then(() => {
  console.log("✅ Connected to MongoDB successfully");
})
.catch((error) => {
  console.error("\n❌ MongoDB connection error:");
  console.error("NAME:", error.name);
  console.error("CODE:", error.code);
  console.error("MESSAGE:", error.message);
  process.exit(1);
});

// Handle MongoDB connection events for resilience
mongoose.connection.on('error', (err) => {
  console.error('❌ MongoDB error:', err.message);
});

mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB disconnected. Attempting reconnection...');
  // Mongoose will automatically try to reconnect
});

mongoose.connection.on('reconnected', () => {
  console.log('✅ MongoDB reconnected successfully');
});

// Monitor connection state
mongoose.connection.on('connected', () => {
  console.log('📡 MongoDB connection established');
});



// =========================
// Security Middleware
// =========================
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// =========================
// Rate Limiting
// =========================
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
  message: {
    error: 'Too many requests from this IP, please try again later.'
  }
});
app.use(limiter);

// =========================
// CORS
// =========================
app.use(cors({
  origin: process.env.FRONTEND_URL || "http://localhost:5173",
  credentials: true
}));

// =========================
// Body Parsers
// =========================
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// =========================
// Routes
// =========================
app.use('/api/auth', authRoutes);
app.use('/api/games', gameRoutes);
app.use('/api/users', userRoutes);

// =========================
// Health Check
// =========================
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// =========================
// Error Handler
// =========================
app.use((err, req, res, next) => {
  console.error('Error:', err);

  if (err.name === 'ValidationError') {
    return res.status(400).json({ error: err.message });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid ID format' });
  }

  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return res.status(400).json({ error: `${field} already exists` });
  }

  res.status(500).json({ error: 'Internal server error' });
});

// =========================
// 404
// =========================
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// =========================
// Socket.io
// =========================
io.use(socketAuth);
io.on('connection', handleConnection(io));

// =========================
// Room Manager
// =========================
roomManager.init();

// =========================
// Cleanup Job
// =========================
const cleanupGuestGames = async () => {
  try {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const result = await mongoose.model('Game').deleteMany({
      gameStatus: 'finished',
      createdAt: { $lt: twentyFourHoursAgo },
      $or: [
        { 'players.white.isGuest': true },
        { 'players.black.isGuest': true }
      ]
    });

    if (result.deletedCount > 0) {
      console.log(`🧹 Cleaned ${result.deletedCount} old guest games`);
    }
  } catch (error) {
    console.error('Cleanup error:', error.message);
  }
};

// Run cleanup every hour
setInterval(cleanupGuestGames, 60 * 60 * 1000);
cleanupGuestGames();

// =========================
// Graceful Shutdown
// =========================
const shutdown = () => {
  roomManager.destroy();
  server.close(() => {
    mongoose.connection.close(false, () => {
      process.exit(0);
    });
  });

  setTimeout(() => {
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// =========================
// Start Server
// =========================
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
