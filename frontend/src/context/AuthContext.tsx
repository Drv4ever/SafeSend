import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiUrl } from '@/lib/api';

export interface User {
  id: string;
  name: string;
  email: string;
  balance: number;
  auditBalance?: number;
  safetyLimit: number;
  nominee?: {
    id: string;
    name: string;
    email: string;
  } | null;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (token: string, user: User) => void;
  logout: () => void;
  updateUser: (user: User) => void;
  refreshProfile: () => Promise<void>;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const savedToken = localStorage.getItem('safesend_token');
    const savedUser = localStorage.getItem('safesend_user');
    if (savedToken && savedUser) {
      setToken(savedToken);
      setUser(JSON.parse(savedUser));
    }
    setLoading(false);
  }, []);

  const login = (newToken: string, newUser: User) => {
    localStorage.setItem('safesend_token', newToken);
    localStorage.setItem('safesend_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  };

  const logout = () => {
    localStorage.removeItem('safesend_token');
    localStorage.removeItem('safesend_user');
    setToken(null);
    setUser(null);
  };

  const updateUser = (newUser: User) => {
    localStorage.setItem('safesend_user', JSON.stringify(newUser));
    setUser(newUser);
  };

  const refreshProfile = async () => {
    if (!token) return;
    try {
      const res = await fetch(apiUrl('/users/me'), {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (res.ok) {
        const data = await res.json();
        updateUser(data.user);
      } else if (res.status === 401) {
        logout();
      }
    } catch (err) {
      console.error('Failed to refresh profile:', err);
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, login, logout, updateUser, refreshProfile, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
