import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { signup, login } from './controllers/auth.controller.js';
import { getMe, setNominee } from './controllers/users.controller.js';
import { 
  createTransfer, 
  cancelTransfer, 
  approveTransfer, 
  rejectTransfer, 
  requestRecall,
  acceptRecall,
  rejectRecall,
  getPendingApprovals,
  getTransactions, 
  getTransactionDetail 
} from './controllers/transfer.controller.js';
import { requireAuth } from './middleware/auth.middleware.js';

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json());

// Auth routes
app.post('/auth/signup', signup);
app.post('/auth/login', login);

// User routes
app.get('/users/me', requireAuth, getMe);
app.patch('/users/me/nominee', requireAuth, setNominee);

// Transfer routes
app.post('/transfer', requireAuth, createTransfer);
app.post('/transfer/:id/cancel', requireAuth, cancelTransfer);
app.post('/transfer/:id/approve', requireAuth, approveTransfer);
app.post('/transfer/:id/reject', requireAuth, rejectTransfer);

// Post-Settlement Recall routes ("Realized Tomorrow" protocol)
app.post('/transfer/:id/recall', requireAuth, requestRecall);
app.post('/transfer/:id/recall/accept', requireAuth, acceptRecall);
app.post('/transfer/:id/recall/reject', requireAuth, rejectRecall);

// Nominee offline inbox route
app.get('/transfers/pending-approvals', requireAuth, getPendingApprovals);

// Transaction history routes
app.get('/transactions', requireAuth, getTransactions);
app.get('/transactions/:id', requireAuth, getTransactionDetail);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'SafeSend API is running' });
});

export default app;


