import dotenv from 'dotenv';
// Load environment variables before anything else
dotenv.config();

import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import routes from './routes';

const app = express();
const port = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.urlencoded({ extended: true })); // Twilio sends form-urlencoded
app.use(bodyParser.json());
app.use('/public', express.static('public')); // Serve static files

// Routes
app.use('/', routes);

// Start Server
app.listen(port, () => {
  console.log(`DriveDesk Relay Backend running on port ${port}`);
});
