import twilio from 'twilio';
import { RequestCard, TwilioConfig } from './types';

import axios from 'axios';
import fs from 'fs-extra';
import path from 'path';

export class MockLLMService {
  static generateRequestCard(transcript: string): RequestCard {
    // Mock logic: simplistic keyword extraction
    const lowerTranscript = transcript.toLowerCase();
    
    const requestCard: RequestCard = {
      request_type: lowerTranscript.includes('pickup') ? 'pickup' : 'delivery',
      time_window: lowerTranscript.includes('morning') ? 'morning' : 'afternoon',
      dropoff_ok: lowerTranscript.includes('leave it') || lowerTranscript.includes('drop off'),
      address_notes: 'Derived from transcript',
      missing_questions: [],
      priority: lowerTranscript.includes('urgent') ? 'high' : 'medium',
      raw_transcript: transcript
    };

    return requestCard;
  }

  static generateBriefing(card: RequestCard): string {
    return `New Request: ${card.request_type.toUpperCase()} | Priority: ${card.priority} | Time: ${card.time_window}. ${card.raw_transcript.substring(0, 50)}...`;
  }

  static async generateTTS(text: string): Promise<string | null> {
    // Check for MiniMax API Key
    const minimaxApiKey = process.env.MINIMAX_API_KEY;
    const minimaxGroupId = process.env.MINIMAX_GROUP_ID;

    if (!minimaxApiKey || !minimaxGroupId) {
      console.log('MiniMax API key/Group ID not found, skipping TTS.');
      return null; 
    }

    try {
      const url = `https://api.minimax.chat/v1/text_to_speech?GroupId=${minimaxGroupId}`;
      const response = await axios.post(url, {
        voice_id: 'male-qn-qingse', // Example voice ID
        text: text,
        model: 'speech-01'
      }, {
        headers: {
          'Authorization': `Bearer ${minimaxApiKey}`,
          'Content-Type': 'application/json'
        },
        responseType: 'arraybuffer' // Important for binary data
      });

      // Save to file
      const timestamp = Date.now();
      const filename = `briefing_${timestamp}.mp3`;
      const publicDir = path.join(process.cwd(), 'public');
      const filePath = path.join(publicDir, filename);

      await fs.ensureDir(publicDir);
      await fs.writeFile(filePath, response.data);

      // Return public URL
      const baseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:3000';
      return `${baseUrl}/public/${filename}`;

    } catch (error) {
      console.error('TTS Generation failed:', error);
      return null;
    }
  }
}

export class TwilioService {
  private client: twilio.Twilio;
  private config: TwilioConfig;

  constructor(config: TwilioConfig) {
    this.config = config;
    this.client = twilio(config.accountSid, config.authToken);
  }

  async sendSMS(to: string, body: string): Promise<string> {
    try {
      const message = await this.client.messages.create({
        body,
        from: this.config.phoneNumber,
        to,
      });
      return message.sid;
    } catch (error) {
      console.error('Error sending SMS:', error);
      throw error;
    }
  }

  getVoiceResponse(callbackUrl: string): string {
    const response = new twilio.twiml.VoiceResponse();
    
    // Japanese greeting
    response.say({ language: 'ja-JP', voice: 'alice' }, 'お電話ありがとうございます。要件をお話しください。');
    
    // Record voicemail
    response.record({
      maxLength: 30,
      playBeep: true,
      recordingStatusCallback: callbackUrl,
      recordingStatusCallbackEvent: ['completed']
    });

    response.say({ language: 'ja-JP', voice: 'alice' }, 'ありがとうございました。');
    response.hangup();

    return response.toString();
  }
}
