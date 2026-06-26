import http from 'http';
import app from './app.js';
import { Server } from 'socket.io';
import './services/queue.service.js';

import { socketService } from './services/socket.service.js';

const PORT = process.env.PORT || 3000;

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*', // We can restrict this in production
    methods: ['GET', 'POST'],
  },
});

socketService.init(io);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
