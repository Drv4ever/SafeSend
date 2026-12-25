import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { TokenPayload } from '../middleware/auth.middleware.js';
import { env } from '../config/env.js';

class SocketService {
  private io: Server | null = null;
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
        const decoded = jwt.verify(token, env.JWT_SECRET) as TokenPayload;
        socket.data.userId = decoded.userId;
        next();
      } catch (err) {
        return next(new Error('Invalid token'));
      }
    });

    io.on('connection', (socket: Socket) => {
      const userId = socket.data.userId;
      // Join a personal room for this user. Built-in, horizontally scalable across multiple nodes.
      socket.join(`user:${userId}`);
      console.log(`[Socket] User ${userId} joined room user:${userId} (Socket: ${socket.id})`);

      socket.on('disconnect', () => {
        console.log(`[Socket] Socket ${socket.id} disconnected (User: ${userId})`);
      });
    });
  }

  emitToUser(userId: string, event: string, data: any) {
    if (!this.io) return;
    this.io.to(`user:${userId}`).emit(event, data);
  }

  emitToUsers(userIds: string[], event: string, data: any) {
    if (!this.io) return;
    for (const userId of userIds) {
      this.io.to(`user:${userId}`).emit(event, data);
    }
  }

  startCountdown(txId: string, senderId: string, receiverId: string, durationSeconds = 60) {
    this.clearCountdown(txId);

    let secondsLeft = durationSeconds;
    
    // Emit initial tick to sender and receiver
    this.emitToUser(senderId, 'transfer:countdown', { txId, secondsLeft, role: 'sender' });
    this.emitToUser(receiverId, 'transfer:incoming-countdown', { txId, secondsLeft, role: 'receiver' });

    const interval = setInterval(() => {
      secondsLeft--;
      this.emitToUser(senderId, 'transfer:countdown', { txId, secondsLeft, role: 'sender' });
      this.emitToUser(receiverId, 'transfer:incoming-countdown', { txId, secondsLeft, role: 'receiver' });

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

  async shutdown(): Promise<void> {
    for (const interval of this.activeCountdowns.values()) {
      clearInterval(interval);
    }
    this.activeCountdowns.clear();
    if (this.io) {
      const io = this.io;
      this.io = null;
      await new Promise<void>((resolve) => {
        io.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
            console.error('[Socket] Error closing Socket.io server:', err);
          }
          resolve();
        });
      });
    }
  }
}

export const socketService = new SocketService();
