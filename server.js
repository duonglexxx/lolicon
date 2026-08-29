// server.js - OpenCode.ai Proxy (FREE MODELS ONLY from models.json)
const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const OPCODE_API_BASE = process.env.OPCODE_API_BASE || 'https://opencode.ai/zen/v1';
const OPCODE_API_KEY = process.env.OPCODE_API_KEY;

// 📌 CHỈ CÁC MODEL FREE (BỎ GEMINI)
const FREE_MODELS = {
  'big-pickle': 'big-pickle',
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
  res.json({ status: 'ok', service: 'OpenCode.ai Proxy - Free Models Only' });
});

// 📌 ENDPOINT /v1/models - Trả về danh sách model free
app.get('/v1/models', (req, res) => {
  const models = Object.keys(FREE_MODELS).map(modelId => ({
    id: modelId,
    object: 'model',
    created: Date.now(),
    owned_by: 'opencode-free'
  }));
  
  res.json({
    object: 'list',
    data: models
  });
});

// 📌 ENDPOINT CHAT COMPLETIONS
app.post('/v1/chat/completions', async (req, res) => {
  try {
    const { model, messages, stream = false, ...rest } = req.body;

    if (!model) {
      return res.status(400).json({ 
        error: { message: 'Model is required', type: 'invalid_request_error' } 
      });
    }

    if (!OPCODE_API_KEY) {
      return res.status(500).json({ 
        error: { message: 'OPCODE_API_KEY not configured', type: 'server_error' } 
      });
    }

    // 🛑 KIỂM TRA: Model có phải là free không?
    const targetModel = FREE_MODELS[model];
    
    if (!targetModel) {
      return res.status(400).json({
        error: {
          message: `Model '${model}' is not a free model. Available free models: ${Object.keys(FREE_MODELS).join(', ')}`,
          type: 'invalid_request_error',
          code: 400
        }
      });
    }

    console.log(`✅ Using free model: ${model} → ${targetModel} (stream: ${stream})`);

    // Xây dựng request payload
    const opcodeRequest = {
      model: targetModel,
      messages: messages,
      stream: stream,
      ...rest
    };

    // Gửi sang OpenCode.ai
    const response = await axios.post(
      `${OPCODE_API_BASE}/chat/completions`,
      opcodeRequest,
      {
        headers: {
          'Authorization': `Bearer ${OPCODE_API_KEY}`,
          'Content-Type': 'application/json'
        },
        timeout: 180000,
        responseType: stream ? 'stream' : 'json'
      }
    );

    // Xử lý streaming
    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      
      response.data.pipe(res);
      
      response.data.on('error', (err) => {
        console.error('❌ Stream error:', err.message);
        if (!res.headersSent) {
          res.status(500).json({ error: { message: 'Stream processing error' } });
        } else {
          res.end();
        }
      });
      return;
    }

    // Transform response về OpenAI format
    const openaiResponse = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model,
      choices: response.data.choices.map(choice => ({
        index: choice.index || 0,
        message: {
          role: choice.message?.role || 'assistant',
          content: choice.message?.content || ''
        },
        finish_reason: choice.finish_reason || 'stop'
      })),
      usage: response.data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    };

    res.json(openaiResponse);

  } catch (error) {
    console.error('❌ Proxy Error:', error.message);
    
    let errorData = { message: 'Internal server error', type: 'proxy_error' };
    let status = error.response?.status || 500;

    if (error.response) {
      try {
        if (error.response.data && typeof error.response.data.on === 'function') {
          let errorString = '';
          for await (const chunk of error.response.data) {
            errorString += chunk;
          }
          const parsed = JSON.parse(errorString);
          errorData = parsed.error || parsed;
        } else if (error.response.data) {
          errorData = error.response.data.error || error.response.data;
        }
      } catch (e) {
        errorData = { message: error.message };
      }
    }

    res.status(status).json({
      error: {
        message: errorData.message || error.message,
        type: errorData.type || 'proxy_error',
        code: status
      }
    });
  }
});

// 📌 CATCH-ALL
app.all('*', (req, res) => {
  res.status(404).json({
    error: {
      message: `Endpoint ${req.path} not found.`,
      type: 'invalid_request_error',
      code: 404
    }
  });
});

app.listen(PORT, () => {
  console.log(`🚀 OpenCode.ai Free Proxy running on port ${PORT}`);
  console.log(`✅ Free models: ${Object.keys(FREE_MODELS).join(', ')}`);
  console.log(`📝 Health check: http://localhost:${PORT}/health`);
});