import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { TokenPayload } from '../middleware/auth.middleware.js';

const JWT_SECRET = process.env.JWT_SECRET || 'safesend-premium-wallet-super-secret-jwt-key-2026';

class SocketService {
  private io: Server | null = null;
  // Map of userId -> Set of socketIds
  private userSockets = new Map<string, Set<string>>();
  // Map of socketId -> userId
  private socketUsers = new Map<string, string>();
  // Map of txId -> NodeJS.Timeout (active countdown intervals)
  private activeCountdowns = new Map<string, NodeJS.Timeout>();

  init(io: Server) {
    this.io = io;

    io.use((socket: Socket, next) => {
      const token = socket.handshake.auth.token || socket.handshake.query.token;
      if (!token) {
        return next(new Error('Authentication token required'));
      }

      try {
        const decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;
        socket.data.userId = decoded.userId;
        next();
      } catch (err) {
        return next(new Error('Invalid token'));
      }
    });

    io.on('connection', (socket: Socket) => {
      const userId = socket.data.userId;
      console.log(`[Socket] User connected: ${userId} (Socket: ${socket.id})`);

      // Register socket connection
      if (!this.userSockets.has(userId)) {
        this.userSockets.set(userId, new Set());
      }
      this.userSockets.get(userId)!.add(socket.id);
      this.socketUsers.set(socket.id, userId);

      socket.on('disconnect', () => {
        console.log(`[Socket] User disconnected: ${userId} (Socket: ${socket.id})`);
        const sockets = this.userSockets.get(userId);
        if (sockets) {
          sockets.delete(socket.id);
          if (sockets.size === 0) {
            this.userSockets.delete(userId);
          }
        }
        this.socketUsers.delete(socket.id);
      });
    });
  }

  emitToUser(userId: string, event: string, data: any) {
    if (!this.io) return;
    const socketIds = this.userSockets.get(userId);
    if (socketIds) {
      for (const socketId of socketIds) {
        this.io.to(socketId).emit(event, data);
      }
    }
  }

  emitToUsers(userIds: string[], event: string, data: any) {
    for (const userId of userIds) {
      this.emitToUser(userId, event, data);
    }
  }

  startCountdown(txId: string, senderId: string, durationSeconds = 60) {
    // Clear any existing countdown for this transaction just in case
    this.clearCountdown(txId);

    let secondsLeft = durationSeconds;
    
    // Emit initial tick
    this.emitToUser(senderId, 'transfer:countdown', { txId, secondsLeft });

    const interval = setInterval(() => {
      secondsLeft--;
      this.emitToUser(senderId, 'transfer:countdown', { txId, secondsLeft });

      if (secondsLeft <= 0) {
        this.clearCountdown(txId);
      }
    }, 1000);

    this.activeCountdowns.set(txId, interval);
  }

  clearCountdown(txId: string) {
    const interval = this.activeCountdowns.get(txId);
    if (interval) {
      clearInterval(interval);
      this.activeCountdowns.delete(txId);
    }
  }
}

export const socketService = new SocketService();
