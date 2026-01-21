# Farktor Panel API

Backend API for Farktor Panel - User Authentication & Management

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure environment:
```bash
cp .env.example .env
# Edit .env with your configuration
```

3. Start development server:
```bash
npm run dev
```

4. Start production server:
```bash
npm start
```

## API Endpoints

- **Base URL**: `http://localhost:20101/api`
- **Documentation**: `http://localhost:20101/api/docs`
- **Health Check**: `http://localhost:20101/health`

### Authentication

- `POST /api/auth/login` - User login
- `POST /api/auth/refresh` - Refresh access token
- `GET /api/auth/me` - Get current user (requires auth)
- `POST /api/auth/logout` - Logout (requires auth)

## Database

- **Type**: SQLite
- **Location**: `../infrastructure/db/farktor.db`
- **Schema**: See `../infrastructure/db/import/generated_schema.sql`

## Environment Variables

```env
PORT=20101
NODE_ENV=development
API_PREFIX=/api
DB_PATH=../infrastructure/db/farktor.db
JWT_SECRET=your-secret-key
JWT_EXPIRES_IN=7d
CORS_ORIGIN=http://localhost:20100
```

## Tech Stack

- Express.js
- SQLite (better-sqlite3)
- JWT Authentication
- Bcrypt for password hashing
- Swagger for API documentation
