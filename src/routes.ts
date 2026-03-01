import express, { Request, Response } from 'express';
import multer from 'multer';
import { RtcTokenBuilder, RtcRole } from 'agora-access-token';
import { TwilioService, MockLLMService } from './services';
import { RequestCard, TwilioConfig } from './types';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// Configuration
const config: TwilioConfig = {
  accountSid: process.env.TWILIO_ACCOUNT_SID || '',
  authToken: process.env.TWILIO_AUTH_TOKEN || '',
  phoneNumber: process.env.TWILIO_PHONE_NUMBER || '',
  driverPhone: process.env.DRIVER_PHONE || '',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || ''
};

const twilioService = new TwilioService(config);

// In-memory store for debug
let latestRequestCard: RequestCard | null = null;

// Call Status Store (MVP)
interface CallStatus {
  status: 'idle' | 'ringing' | 'accepted' | 'voicemail';
  updatedAt: number;
  reason?: string;
}

const callStatusMap = new Map<string, CallStatus>();

// Health Check
router.get('/health', (req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

// API: Call Status Update
router.post('/api/call/status', (req: Request, res: Response) => {
  const { channelName, status, reason } = req.body;
  if (!channelName || !status) {
    return res.status(400).json({ error: 'Missing channelName or status' });
  }
  
  const newStatus: CallStatus = {
    status,
    updatedAt: Date.now(),
    reason
  };
  
  callStatusMap.set(channelName, newStatus);
  console.log(`Call status updated for ${channelName}: ${status}`);
  res.json(newStatus);
});

// API: Get Call Status
router.get('/api/call/status', (req: Request, res: Response) => {
  const channelName = req.query.channelName as string;
  if (!channelName) {
    return res.status(400).json({ error: 'Missing channelName' });
  }
  
  const status = callStatusMap.get(channelName) || { status: 'idle', updatedAt: Date.now() };
  res.json(status);
});

// Debug Latest Request Card
router.get('/debug/latest', (req: Request, res: Response) => {
  res.status(200).json(latestRequestCard || { message: 'No request card generated yet' });
});

// API: Get Latest Request Card
router.get('/api/request/latest', (req: Request, res: Response) => {
  res.status(200).json(latestRequestCard || { message: 'No request card generated yet' });
});

// API: Generate Agora Token
router.get('/api/agora/token', (req: Request, res: Response) => {
  const channelName = req.query.channelName as string;
  const uid = req.query.uid ? parseInt(req.query.uid as string, 10) : 0;
  const role = req.query.role === 'publisher' ? RtcRole.PUBLISHER : RtcRole.SUBSCRIBER;
  const expirationTimeInSeconds = 3600;
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpiredTs = currentTimestamp + expirationTimeInSeconds;

  const appID = process.env.AGORA_APP_ID;
  const appCertificate = process.env.AGORA_APP_CERTIFICATE;

  if (!appID || !appCertificate) {
    return res.status(500).json({ error: 'Agora credentials not configured' });
  }

  const token = RtcTokenBuilder.buildTokenWithUid(appID, appCertificate, channelName, uid, role, privilegeExpiredTs);
  res.json({ token });
});

// API: Briefing TTS
router.post('/api/briefing/tts', async (req: Request, res: Response) => {
  try {
    const { text } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'Missing text' });
    }

    const audioUrl = await MockLLMService.generateTTS(text);
    if (!audioUrl) {
      // Fallback: return null so frontend uses browser TTS
      return res.json({ audioUrl: null });
    }

    res.json({ audioUrl });
  } catch (error) {
    console.error('Error in briefing TTS:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// API: Voicemail Upload
router.post('/api/voicemail/upload', upload.single('audio'), async (req: Request, res: Response) => {
  try {
    const transcript = req.body.transcript || 'Voicemail received via web. Transcript unavailable in MVP.';
    
    // Generate Request Card
    const requestCard = MockLLMService.generateRequestCard(transcript);
    
    // Store for debug/driver fetch
    latestRequestCard = requestCard;

    // Generate Briefing
    const briefing = MockLLMService.generateBriefing(requestCard);

    // Mock briefing audio URL (e.g. could be a TTS service or static file)
    // For demo, we'll return a placeholder or null if frontend handles TTS
    const briefingAudioUrl = await MockLLMService.generateTTS(briefing);

    res.json({
      transcript,
      requestCard,
      briefingAudioUrl,
      briefingText: briefing // Also return text for frontend to display
    });
  } catch (error) {
    console.error('Error in voicemail upload:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// API: Voicemail Text Fallback
router.post('/api/voicemail/text', async (req: Request, res: Response) => {
  try {
    const { transcript } = req.body;
    
    if (!transcript) {
        return res.status(400).json({ error: 'Missing transcript' });
    }

    // Generate Request Card
    const requestCard = MockLLMService.generateRequestCard(transcript);
    
    // Store for debug/driver fetch
    latestRequestCard = requestCard;

    // Generate Briefing
    const briefing = MockLLMService.generateBriefing(requestCard);

    // Generate TTS URL
    const briefingAudioUrl = await MockLLMService.generateTTS(briefing);

    res.json({
      transcript,
      requestCard,
      briefingAudioUrl,
      briefingText: briefing
    });
  } catch (error) {
    console.error('Error in voicemail text fallback:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// 1) POST /voice/incoming
router.post('/voice/incoming', (req: Request, res: Response) => {
  const callbackUrl = `${config.publicBaseUrl}/voice/recording-callback`;
  const twiml = twilioService.getVoiceResponse(callbackUrl);
  
  res.type('text/xml');
  res.send(twiml);
});

// 2) POST /voice/recording-callback
router.post('/voice/recording-callback', async (req: Request, res: Response) => {
  try {
    const { RecordingUrl, CallSid, transcript, Transcript } = req.body;
    
    // Determine transcript: manual override or default
    const effectiveTranscript = transcript || Transcript || 'Voicemail received. Transcript unavailable in MVP.';

    // Generate Request Card
    const requestCard = MockLLMService.generateRequestCard(effectiveTranscript);
    
    // Add audio url to notes if available
    if (RecordingUrl) {
      requestCard.address_notes += ` | Audio: ${RecordingUrl}`;
    }

    // Store for debug
    latestRequestCard = requestCard;

    // Generate Briefing
    const briefing = MockLLMService.generateBriefing(requestCard);

    // Send SMS
    if (config.driverPhone) {
        // Send SMS asynchronously to not block response
        twilioService.sendSMS(config.driverPhone, briefing).catch(err => {
            console.error('Failed to send SMS:', err);
        });
    }

    res.status(200).end();
  } catch (error) {
    console.error('Error in recording callback:', error);
    res.status(500).send('Internal Server Error');
  }
});

export default router;
