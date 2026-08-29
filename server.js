// server.js - OpenCode Proxy cho Janitor AI
const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

const OPENCODE_API_BASE = process.env.OPENCODE_API_BASE || 'https://opencode.ai/zen/v1';
const OPENCODE_API_KEY = process.env.OPENCODE_API_KEY;

// Model free được phép
const ALLOWED_MODELS = {
  'deepseek-v4-flash-free': 'deepseek-v4-flash-free',
  'muse-spark-1.2-contributor-free': 'muse-spark-1.2-contributor-free',
  'mimo-v2.5-free': 'mimo-v2.5-free',
  'hy3-free': 'hy3-free',
  'ling-3.0-flash-fin-free': 'ling-3.0-flash-fin-free',
  'nemotron-3-ultra-free': 'nemotron-3-ultra-free',
  'nemotron-3.5-lightning-free': 'nemotron-3.5-lightning-free',
  'laguna-s-2.1-free': 'laguna-s-2.1-free'
};

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    models: Object.keys(ALLOWED_MODELS) 
  });
});

// GET models
app.get('/v1/models', (req, res) => {
  res.json({
    object: 'list',
    data: Object.keys(ALLOWED_MODELS).map(id => ({
      id,
      object: 'model',
      created: Date.now(),
      owned_by: 'opencode'
    }))
  });
});

// MAIN ENDPOINT
app.post('/v1/chat/completions', async (req, res) => {
  try {
    const { model, messages, stream, max_tokens = 1500, ...rest } = req.body;

    // Validate
    if (!model) {
      return res.status(400).json({ 
        error: { message: 'Model is required' } 
      });
    }

    if (!OPENCODE_API_KEY) {
      return res.status(500).json({ 
        error: { message: 'API key not configured' } 
      });
    }

    // Check model
    const targetModel = ALLOWED_MODELS[model];
    if (!targetModel) {
      return res.status(400).json({
        error: { 
          message: `Model '${model}' not available. Use: ${Object.keys(ALLOWED_MODELS).join(', ')}` 
        }
      });
    }

    console.log(`📨 [${new Date().toISOString()}] Model: ${model} | Messages: ${messages?.length || 0}`);

    // Gửi request đến OpenCode
    const response = await axios({
      method: 'POST',
      url: `${OPENCODE_API_BASE}/chat/completions`,
      data: {
        model: targetModel,
        messages,
        stream: stream || false,
        max_tokens: Math.max(max_tokens, 500),
        temperature: rest.temperature || 0.9,
        top_p: rest.top_p || 0.9,
        ...rest
      },
      headers: {
        'Authorization': `Bearer ${OPENCODE_API_KEY}`,
        'Content-Type': 'application/json'
      },
      timeout: 120000,
      responseType: stream ? 'stream' : 'json'
    });

    // Xử lý stream
    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      
      response.data.pipe(res);
      response.data.on('error', () => res.end());
      return;
    }

    // Lấy content
    const content = response.data?.choices?.[0]?.message?.content || '';
    const finishReason = response.data?.choices?.[0]?.finish_reason || 'stop';

    // Nếu content rỗng do max_tokens
    if (!content && finishReason === 'length') {
      return res.status(400).json({
        error: {
          message: 'Response cut off. Increase max_tokens or shorten prompt.',
          finish_reason: 'length',
          max_tokens: Math.max(max_tokens, 500)
        }
      });
    }

    // Trả về OpenAI format
    res.json({
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: content || 'No response from OpenCode.ai'
        },
        finish_reason: finishReason
      }],
      usage: response.data?.usage || {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0
      }
    });

  } catch (error) {
    console.error('❌ Error:', error.message);
    
    // Trả về lỗi đơn giản cho Janitor AI
    res.status(error.response?.status || 500).json({
      error: {
        message: error.response?.data?.error?.message || error.message || 'Internal server error',
        type: 'proxy_error'
      }
    });
  }
});

// Start server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 Proxy running on port ${PORT}`);
    console.log(`📋 Models:`, Object.keys(ALLOWED_MODELS));
  });
}

module.exports = app;