import type { Account, BattleshipBoard, GameStatus, Reveal } from '@honglinwei/arcade-core';

export type { GameStatus };

export interface User {
  id: number;
  email: string;
  username: string;
}

export interface AppEnv {
  Variables: {
    user: User | null;
    tokenHash: string | null;
  };
}

export interface Context {
  user: User | null;
  tokenHash: string | null;
  service: boolean;
}

export interface Player {
  id: number | null;
  username: string;
}

export interface CounterDocument {
  _id: 'users' | 'games' | 'liarsDiceGames' | 'chatMessages';
  seq: number;
}

export interface UserDocument {
  _id: number;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

export interface SessionDocument {
  _id: string;
  userId: number;
  expiresAt: Date;
}

export interface GameDocument {
  _id: number;
  status: GameStatus;
  ai: boolean;
  players: Player[];
  boards: BattleshipBoard[];
  turn: number | null;
  winner: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export type GameSummaryDocument = Omit<GameDocument, 'boards'>;

export interface LiarsDiceGameDocument {
  _id: number;
  status: GameStatus;
  players: Account[];
  winner: number | null;
  reveals: Reveal[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMessageDocument {
  _id: number;
  userId: number;
  username: string;
  text: string;
  createdAt: Date;
}
