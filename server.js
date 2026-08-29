// server.js - OpenAI to OpenCode.ai API Proxy (Free Models Only)
// Deployable on Vercel as a Serverless Function

const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Configuration
const OPENCODE_API_BASE = process.env.OPENCODE_API_BASE || 'https://opencode.ai/zen/v1';
const OPENCODE_API_KEY = process.env.OPENCODE_API_KEY;

// 📌 DANH SÁCH MODEL FREE TỪ models.json
const FREE_MODELS = [
  'deepseek-v4-flash-free',
  'muse-spark-1.2-contributor-free',
  'mimo-v2.5-free',
  'hy3-free',
  'ling-3.0-flash-fin-free',
  'nemotron-3-ultra-free',
  'nemotron-3.5-lightning-free',
  'laguna-s-2.1-free'
];

// Tạo whitelist cho các model free
const ALLOWED_MODELS = {};
FREE_MODELS.forEach(model => {
  ALLOWED_MODELS[model] = model;
});

console.log('✅ Allowed free models:', Object.keys(ALLOWED_MODELS));

// 📌 Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'OpenCode.ai Free Proxy',
    free_models: Object.keys(ALLOWED_MODELS),
    timestamp: new Date().toISOString()
  });
});

// 📌 GET /v1/models - Danh sách model free
app.get('/v1/models', (req, res) => {
  const models = Object.keys(ALLOWED_MODELS).map(modelId => ({
    id: modelId,
    object: 'model',
    created: Math.floor(Date.now() / 1000),
    owned_by: 'opencode-free'
  }));

  res.json({
    object: 'list',
    data: models
  });
});

// 📌 POST /v1/chat/completions - Chat completion
app.post('/v1/chat/completions', async (req, res) => {
  try {
    const { model, messages, stream, raw, ...rest } = req.body;

    // Validate model
    if (!model) {
      return res.status(400).json({
        error: {
          message: 'Model is required',
          type: 'invalid_request_error'
        }
      });
    }

    // Check API key
    if (!OPENCODE_API_KEY) {
      return res.status(500).json({
        error: {
          message: 'OPENCODE_API_KEY not configured',
          type: 'server_error'
        }
      });
    }

    // 🛑 Kiểm tra model có trong danh sách free không
    const targetModel = ALLOWED_MODELS[model];
    if (!targetModel) {
      return res.status(400).json({
        error: {
          message: `Model '${model}' is not free. Available free models: ${Object.keys(ALLOWED_MODELS).join(', ')}`,
          type: 'invalid_request_error',
          code: 400
        }
      });
    }

    console.log(`✅ [${new Date().toISOString()}] Using: ${model} | Stream: ${stream ? 'Yes' : 'No'} | Raw: ${raw ? 'Yes' : 'No'}`);

    // Build request
    const opencodeRequest = {
      model: targetModel,
      messages: messages,
      stream: stream ?? false,
      ...rest
    };

    // Send to OpenCode.ai
    const response = await axios({
      method: 'POST',
      url: `${OPENCODE_API_BASE}/chat/completions`,
      data: opencodeRequest,
      headers: {
        'Authorization': `Bearer ${OPENCODE_API_KEY}`,
        'Content-Type': 'application/json'
      },
      timeout: 180000,
      responseType: stream ? 'stream' : 'json'
    });

    // Handle streaming
    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      // Nếu raw=true và stream, chỉ lấy content từ stream
      if (raw) {
        let fullContent = '';
        response.data.on('data', (chunk) => {
          const chunkStr = chunk.toString();
          const lines = chunkStr.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6);
              if (data !== '[DONE]') {
                try {
                  const parsed = JSON.parse(data);
                  const content = parsed.choices?.[0]?.delta?.content || '';
                  fullContent += content;
                  // Gửi từng phần content
                  res.write(content);
                } catch (e) {
                  // Skip invalid JSON
                }
              }
            }
          }
        });

        response.data.on('end', () => {
          res.end();
        });

        response.data.on('error', (err) => {
          console.error('❌ Stream Error:', err.message);
          if (!res.headersSent) {
            res.status(500).json({ error: { message: 'Stream processing error' } });
          } else {
            res.end();
          }
        });
      } else {
        // Stream bình thường
        response.data.pipe(res);
        response.data.on('error', (err) => {
          console.error('❌ Stream Error:', err.message);
          if (!res.headersSent) {
            res.status(500).json({ error: { message: 'Stream processing error' } });
          } else {
            res.end();
          }
        });
        response.data.on('end', () => {
          res.end();
        });
      }
      return;
    }

    // Lấy content từ response
    const content = response.data.choices?.[0]?.message?.content || '';

    // Nếu raw=true, chỉ trả về content dạng text thuần
    if (raw) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(content);
    }

    // Transform to OpenAI format (non-stream)
    const openaiResponse = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model,
      choices: response.data.choices?.map(choice => ({
        index: choice.index || 0,
        message: {
          role: choice.message?.role || 'assistant',
          content: content
        },
        finish_reason: choice.finish_reason || 'stop'
      })) || [],
      usage: response.data.usage || {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0
      }
    };

    res.json(openaiResponse);

  } catch (error) {
    console.error('❌ Proxy Error:', error.message);

    let errorData = { message: 'Internal server error', type: 'proxy_error' };
    let status = error.response?.status || 500;

    if (error.response) {
      try {
        if (error.response.data && typeof error.response.data.on === 'function') {
          // Handle stream error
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

// 📌 Root endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'OpenCode.ai Free Proxy',
    version: '1.0.0',
    endpoints: {
      health: '/health',
      models: '/v1/models',
      chat: '/v1/chat/completions'
    },
    free_models: Object.keys(ALLOWED_MODELS)
  });
});

// 📌 Catch-all
app.all('*', (req, res) => {
  res.status(404).json({
    error: {
      message: `Endpoint ${req.path} not found`,
      type: 'invalid_request_error',
      code: 404
    }
  });
});

// For local development
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 OpenCode.ai Free Proxy running on port ${PORT}`);
    console.log(`✅ Health: http://localhost:${PORT}/health`);
    console.log(`📋 Free models:`, Object.keys(ALLOWED_MODELS));
  });
}

// For Vercel serverless
module.exports = app;