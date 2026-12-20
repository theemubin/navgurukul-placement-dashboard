const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
// Restart trigger for nodemon - port change
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const passport = require('./config/passport');
const { initRedis, getRedisStats, getClient } = require('./config/redis');

let RedisStore = null;
try {
  ({ RedisStore } = require('connect-redis'));
} catch (error) {
  console.warn('[Redis] connect-redis package is unavailable; sessions will use the default store');
}

// Initialize Redis Client
initRedis();

// Import routes
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const jobRoutes = require('./routes/jobs');
const applicationRoutes = require('./routes/applications');
const skillRoutes = require('./routes/skills');
const notificationRoutes = require('./routes/notifications');
const statsRoutes = require('./routes/stats');
const settingsRoutes = require('./routes/settings');
const placementCycleRoutes = require('./routes/placementCycles');
const campusRoutes = require('./routes/campuses');
const selfApplicationRoutes = require('./routes/selfApplications');
const jobReadinessRoutes = require('./routes/jobReadiness');
const bulkUploadRoutes = require('./routes/bulkUpload');
const utilsRoutes = require('./routes/utils');
const questionRoutes = require('./routes/questions');
const discordRoutes = require('./routes/discord');
const publicRoutes = require('./routes/public');
const featuredPlacementRoutes = require('./routes/featuredPlacements');
const leadRoutes = require('./routes/leads');
const scamReportsRoutes = require('./routes/scamReports');
const gharIntegrationRoutes = require('./routes/gharIntegration');
const loginBackgroundRoutes = require('./routes/loginBackgrounds');
const atsRoutes = require('./routes/ats');
const postPlacementRoutes = require('./routes/postPlacements');
const dailyTrackerRoutes = require('./routes/dailyTrackers');
const dailyTrackerMonitoringRoutes = require('./routes/dailyTrackerMonitoring');
const whatsNewRoutes = require('./routes/whatsNew');
const attendanceLinkRoutes = require('./routes/attendanceLink'); // Attendance app sign-in: saves school and campus there

const swaggerUi = require('swagger-ui-express');
const swaggerSpecs = require('./config/swagger');


const app = express();
// trust proxy so secure cookies work behind proxies (Render, Heroku, etc.)
app.set('trust proxy', 1);

// Middleware
const allowedOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000'];
// Allow known production frontend by default so deployed site works even if env not set
if (process.env.NODE_ENV === 'production') {
  allowedOrigins.push('https://navgurukul-placement-frontend.onrender.com');
}
if (process.env.FRONTEND_URL) allowedOrigins.push(process.env.FRONTEND_URL);
console.log('NODE_ENV:', process.env.NODE_ENV, 'FRONTEND_URL:', process.env.FRONTEND_URL);
console.log('CORS allowed origins:', allowedOrigins);
app.use(cors({
  origin: function (origin, callback) {
    // Allow non-browser tools or same-origin requests that don't set Origin
    if (!origin) {
      return callback(null, true);
    }

    // Allow any onrender.com origin or localhost
    if (
      origin.includes('localhost') ||
      origin.includes('127.0.0.1') ||
      origin.endsWith('.onrender.com') ||
      allowedOrigins.includes(origin)
    ) {
      return callback(null, true);
    }

    console.warn(`CORS: origin ${origin} not explicitly allowed. rejecting.`);
    callback(null, false);
  },
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Configure Session Store (using Redis when available)
const sessionOptions = {
  secret: process.env.SESSION_SECRET || 'your_session_secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
};

if (process.env.REDIS_ENABLED !== 'false') {
  const redisClient = getClient();
  if (redisClient && RedisStore) {
    sessionOptions.store = new RedisStore({
      client: redisClient,
      prefix: 'session:'
    });
  }
}

app.use(session(sessionOptions));
app.use(passport.initialize());
app.use(passport.session());

// Swagger Documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpecs, {
  swaggerOptions: {
    persistAuthorization: true,
  },
  customSiteTitle: 'Placement Dashboard API Docs',
}));


// Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/skills', skillRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/placement-cycles', placementCycleRoutes);
app.use('/api/campuses', campusRoutes);
app.use('/api/self-applications', selfApplicationRoutes);
app.use('/api/job-readiness', jobReadinessRoutes);
app.use('/api/bulk-upload', bulkUploadRoutes);
app.use('/api/utils', utilsRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/discord', discordRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/featured-placements', featuredPlacementRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/scam-reports', scamReportsRoutes);
app.use('/api/ghar', gharIntegrationRoutes);
app.use('/api/login-backgrounds', loginBackgroundRoutes);
app.use('/api/ats', atsRoutes);
app.use('/api/post-placements', postPlacementRoutes);
app.use('/api/daily-trackers', dailyTrackerRoutes);
app.use('/api/daily-tracker-monitoring', dailyTrackerMonitoringRoutes);
app.use('/api/whats-new', whatsNewRoutes);
app.use('/api/attendance', attendanceLinkRoutes);

// Redirect root to frontend
app.get('/', (req, res) => {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  res.redirect(frontendUrl);
});

// Serve uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Health check with detailed status
app.get('/api/health', async (req, res) => {
  const startTime = Date.now();

  // Check MongoDB connection
  let dbStatus = 'disconnected';
  let dbLatency = null;
  let dbName = null;

  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      const dbStart = Date.now();
      await mongoose.connection.db.admin().ping();
      dbLatency = Date.now() - dbStart;
      dbStatus = 'connected';
      dbName = mongoose.connection.name;
    } else {
      dbStatus = `error: MongoDB connection is not ready (state ${mongoose.connection.readyState})`;
    }
  } catch (err) {
    dbStatus = 'error: ' + err.message;
  }

  const isProduction = process.env.MONGODB_URI && process.env.MONGODB_URI.includes('mongodb+srv');
  const redisInfo = await getRedisStats();

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    server: {
      uptime: process.uptime(),
      memoryUsage: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + ' MB'
    },
    database: {
      status: dbStatus,
      name: dbName,
      type: isProduction ? 'cloud (MongoDB Atlas)' : 'local',
      latency: dbLatency ? dbLatency + ' ms' : null
    },
    redis: redisInfo,
    push: { enabled: require('./services/pushService').isEnabled() },
    responseTime: (Date.now() - startTime) + ' ms'
  });
});

// Sync endpoint - triggers data sync from production (for development only)
app.post('/api/sync-from-production', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ message: 'Sync not allowed in production' });
  }

  const { productionUri } = req.body;
  if (!productionUri) {
    return res.status(400).json({ message: 'Production MongoDB URI required' });
  }

  try {
    const { exec } = require('child_process');
    const util = require('util');
    const execPromise = util.promisify(exec);

    // Run mongodump and mongorestore
    const localUri = 'mongodb://localhost:27017/placement_dashboard';
    const command = `mongodump --uri="${productionUri}" --archive | mongorestore --uri="${localUri}" --archive --drop`;

    await execPromise(command);
    res.json({ message: 'Sync completed successfully!' });
  } catch (error) {
    console.error('Sync error:', error);
    res.status(500).json({ message: 'Sync failed: ' + error.message });
  }
});

// Error handling middleware
// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error Stack:', err.stack);

  if (err instanceof require('multer').MulterError) {
    console.error('Multer Error:', err);
    return res.status(400).json({
      message: 'File upload error',
      error: err.message,
      code: err.code
    });
  }

  res.status(500).json({
    message: 'Something went wrong!',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// Connect to Database
mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    console.log('MongoDB Connected');
    // Initialize Discord Bot
    const discordService = require('./services/discordService');
    const { startInterestRequestScheduler } = require('./services/interestRequestScheduler');
    const { startLongTermStudentCycleScheduler } = require('./services/longTermStudentCycleService');
    discordService.initialize();
    startInterestRequestScheduler();
    startLongTermStudentCycleScheduler();
    // Logs whether phone push notifications are on (needs Firebase credentials)
    require('./services/pushService').isEnabled();
  })
  .catch(err => {
    console.error('MongoDB Connection Error:', err);
  });

const PORT = process.env.PORT || 5001;

// Start server and attach helpful error handling
const server = app.listen(PORT, () => {
  console.log(`Server running on port http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`Failed to start server: port ${PORT} is already in use (EADDRINUSE).`);
    console.error('Troubleshooting tips:');
    console.error(`  - Find the process using the port: lsof -ti TCP:${PORT} -sTCP:LISTEN`);
    console.error('  - Kill it: kill <PID> (or `lsof -ti TCP:5001 -sTCP:LISTEN | xargs kill -9`)');
    console.error('  - Or change the PORT env var to use a different port: PORT=5002 npm run dev');
    // In dev we prefer to exit and let the process manager (nodemon) restart
    process.exit(1);
  }
  console.error('Server error:', err);
  process.exit(1);
});

// Global handlers for unexpected errors to give clearer messages during development
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  // Recommended: dump and exit to allow process managers to restart
  setTimeout(() => process.exit(1), 1000);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  setTimeout(() => process.exit(1), 1000);
});

module.exports = app;
