import http from 'http';
import dotenv from 'dotenv';
import app from './src/app.js';
import { connectDB, disconnectDB, sanitizeDbErrorMessage } from './src/config/db.js';
import { initSocket } from './src/sockets/socket.js';

dotenv.config();

const PORT = process.env.PORT || 5000;

let server = null;
let isShuttingDown = false;

const shutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Server] Received ${signal}. Closing HTTP server and MongoDB connection...`);

  const forceTimer = setTimeout(() => {
    console.error('[Server] Forced exit after shutdown timeout.');
    process.exit(1);
  }, 5000);
  forceTimer.unref();

  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDB();
    console.log('[Server] Graceful shutdown complete.');
    process.exit(0);
  } catch (err) {
    console.error('[Server] Error during shutdown:', sanitizeDbErrorMessage(err?.message || String(err)));
    process.exit(1);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => {
  console.error('[Server] Unhandled Rejection:', sanitizeDbErrorMessage(err?.message || String(err)));
});

const startServer = async () => {
  try {
    await connectDB();

    server = http.createServer(app);
    initSocket(server);

    server.listen(PORT, () => {
      console.log(`[Server] ProjectHub Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
      console.log(`[Server] API Base URL: http://localhost:${PORT}/api/v1`);
    });
  } catch (error) {
    console.error('[Server] Startup aborted:', sanitizeDbErrorMessage(error?.message || String(error)));
    process.exit(1);
  }
};

startServer();
