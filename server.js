require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const xss = require('xss-clean');
const hpp = require('hpp');
const path = require('path');

// Import custom middleware and utilities
const errorHandler = require('./middleware/errorHandler');
const requestLogger = require('./middleware/requestLogger');
const responseTime = require('./middleware/responseTime');

// Import database connection
const { connectDB } = require('./config/database');

// Import Socket.IO setup
const { initializeSocket } = require('./services/socketService');

// Import Redis client
const { redisClient } = require('./config/redis');

// Import logger
const logger = require('./config/logger');

// Import routes
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const productRoutes = require('./routes/productRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const orderRoutes = require('./routes/orderRoutes');
const cartRoutes = require('./routes/cartRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const chatRoutes = require('./routes/chatRoutes');
const videoRoutes = require('./routes/videoRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const adminRoutes = require('./routes/adminRoutes');
const searchRoutes = require('./routes/searchRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');

// Import Swagger documentation
const swaggerDocs = require('./docs/swagger');

// Import background jobs
const { startBackgroundJobs } = require('./services/backgroundJobs');

// Import monitoring
const { initializeMonitoring } = require('./services/monitoringService');

const app = express();
const server = require('http').createServer(app);

// Initialize Socket.IO
const io = initializeSocket(server);

// Connect to database
connectDB();

// Initialize Redis
redisClient.connect().catch(console.error);

// Initialize monitoring
initializeMonitoring(app);

// Basic middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'", "https://api.stripe.com"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
    },
  },
}));

app.use(compression());
app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? process.env.FRONTEND_URL?.split(',')
    : ['http://localhost:3000', 'http://localhost:3001'],
  credentials: true,
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100, // limit each IP to 100 requests per windowMs
  message: {
    error: 'Too many requests from this IP, please try again later.',
    retryAfter: Math.ceil((parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000) / 1000),
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/', limiter);

// Body parsing middleware
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Data sanitization against NoSQL query injection
app.use(mongoSanitize());

// Data sanitization against XSS
app.use(xss());

// Prevent parameter pollution
app.use(hpp({
  whitelist: [
    'price',
    'rating',
    'category',
    'brand',
    'sort',
    'limit',
    'page',
    'search',
    'fields',
    'populate'
  ]
}));

// Logging middleware
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));
}

// Custom middleware
app.use(requestLogger);
app.use(responseTime);

// Serve static files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/public', express.static(path.join(__dirname, 'public')));

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Server is healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV,
    version: process.env.npm_package_version,
  });
});

// API routes
app.use(`/api/${process.env.API_VERSION || 'v1'}/auth`, authRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/users`, userRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/products`, productRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/vendors`, vendorRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/orders`, orderRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/cart`, cartRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/reviews`, reviewRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/categories`, categoryRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/payments`, paymentRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/upload`, uploadRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/chat`, chatRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/video`, videoRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/notifications`, notificationRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/admin`, adminRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/search`, searchRoutes);
app.use(`/api/${process.env.API_VERSION || 'v1'}/analytics`, analyticsRoutes);

// Swagger API documentation
if (process.env.NODE_ENV === 'development') {
  app.use('/api-docs', swaggerDocs.serve, swaggerDocs.setup);
}

// 404 handler
app.all('*', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'Route not found',
    message: `Can't find ${req.originalUrl} on this server!`,
    availableRoutes: {
      auth: `/api/${process.env.API_VERSION || 'v1'}/auth`,
      users: `/api/${process.env.API_VERSION || 'v1'}/users`,
      products: `/api/${process.env.API_VERSION || 'v1'}/products`,
      vendors: `/api/${process.env.API_VERSION || 'v1'}/vendors`,
      orders: `/api/${process.env.API_VERSION || 'v1'}/orders`,
      cart: `/api/${process.env.API_VERSION || 'v1'}/cart`,
      reviews: `/api/${process.env.API_VERSION || 'v1'}/reviews`,
      categories: `/api/${process.env.API_VERSION || 'v1'}/categories`,
      payments: `/api/${process.env.API_VERSION || 'v1'}/payments`,
      upload: `/api/${process.env.API_VERSION || 'v1'}/upload`,
      chat: `/api/${process.env.API_VERSION || 'v1'}/chat`,
      video: `/api/${process.env.API_VERSION || 'v1'}/video`,
      notifications: `/api/${process.env.API_VERSION || 'v1'}/notifications`,
      admin: `/api/${process.env.API_VERSION || 'v1'}/admin`,
      search: `/api/${process.env.API_VERSION || 'v1'}/search`,
      analytics: `/api/${process.env.API_VERSION || 'v1'}/analytics`,
      health: '/health',
      docs: '/api-docs'
    }
  });
});

// Global error handler (must be last)
app.use(errorHandler);

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received. Shutting down gracefully');
  server.close(() => {
    logger.info('Process terminated');
    process.exit(0);
  });
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received. Shutting down gracefully');
  server.close(() => {
    logger.info('Process terminated');
    process.exit(0);
  });
});

// Start background jobs
if (process.env.NODE_ENV === 'production') {
  startBackgroundJobs();
}

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  logger.info(`🚀 Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  logger.info(`📚 API Documentation available at http://localhost:${PORT}/api-docs`);
  logger.info(`🏥 Health check available at http://localhost:${PORT}/health`);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (err, promise) => {
  logger.error('Unhandled Promise Rejection:', err.message);
  server.close(() => {
    process.exit(1);
  });
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception:', err.message);
  logger.error('Shutting down the server due to Uncaught Exception');
  process.exit(1);
});

module.exports = { app, server, io };
