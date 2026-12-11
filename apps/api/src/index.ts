import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(
  cors({
    origin: process.env.APP_ORIGIN ?? 'http://localhost:3000',
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'tracedocs-api', timestamp: new Date().toISOString() });
});

app.listen(port, () => {
  console.log(`[tracedocs-api] listening on http://localhost:${port}`);
});
