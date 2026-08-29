// server.js - OpenAI to OpenCode.ai API Proxy (Free Models Only) với Debug Logging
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

// 📌 Logging middleware - Log tất cả requests
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  console.log(`\n📥 [${timestamp}] ${req.method} ${req.url}`);
  console.log(`📋 Headers:`, JSON.stringify(req.headers, null, 2));
  
  // Log body nếu có
  if (req.body && Object.keys(req.body).length > 0) {
    console.log(`📦 Body:`, JSON.stringify(req.body, null, 2));
  }
  
  // Capture response
  const originalSend = res.send;
  const originalJson = res.json;
  
  res.send = function(data) {
    console.log(`📤 [${timestamp}] Response Status: ${res.statusCode}`);
    console.log(`📤 Response Body:`, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    return originalSend.call(this, data);
  };
  
  res.json = function(data) {
    console.log(`📤 [${timestamp}] Response Status: ${res.statusCode}`);
    console.log(`📤 Response JSON:`, JSON.stringify(data, null, 2));
    return originalJson.call(this, data);
  };
  
  next();
});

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
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  try {
    console.log(`\n🔍 [${requestId}] === START REQUEST ===`);
    console.log(`🔍 [${requestId}] OPENCODE_API_BASE: ${OPENCODE_API_BASE}`);
    console.log(`🔍 [${requestId}] OPENCODE_API_KEY exists: ${!!OPENCODE_API_KEY}`);
    
    const { model, messages, stream, raw, ...rest } = req.body;

    console.log(`🔍 [${requestId}] Model: ${model}`);
    console.log(`🔍 [${requestId}] Stream: ${stream}`);
    console.log(`🔍 [${requestId}] Raw: ${raw}`);
    console.log(`🔍 [${requestId}] Messages count: ${messages?.length || 0}`);
    
    if (messages && messages.length > 0) {
      console.log(`🔍 [${requestId}] First message:`, JSON.stringify(messages[0], null, 2));
      console.log(`🔍 [${requestId}] Last message:`, JSON.stringify(messages[messages.length - 1], null, 2));
    }

    // Validate model
    if (!model) {
      console.log(`❌ [${requestId}] Error: Model is required`);
      return res.status(400).json({
        error: {
          message: 'Model is required',
          type: 'invalid_request_error'
        }
      });
    }

    // Check API key
    if (!OPENCODE_API_KEY) {
      console.log(`❌ [${requestId}] Error: OPENCODE_API_KEY not configured`);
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
      console.log(`❌ [${requestId}] Error: Model '${model}' not in free list`);
      console.log(`📋 [${requestId}] Available models:`, Object.keys(ALLOWED_MODELS));
      return res.status(400).json({
        error: {
          message: `Model '${model}' is not free. Available free models: ${Object.keys(ALLOWED_MODELS).join(', ')}`,
          type: 'invalid_request_error',
          code: 400
        }
      });
    }

    console.log(`✅ [${requestId}] Target Model: ${targetModel}`);

    // Build request
    const opencodeRequest = {
      model: targetModel,
      messages: messages,
      stream: stream ?? false,
      ...rest
    };

    console.log(`🔍 [${requestId}] Request to OpenCode.ai:`, JSON.stringify(opencodeRequest, null, 2));

    // Send to OpenCode.ai
    console.log(`🚀 [${requestId}] Sending request to ${OPENCODE_API_BASE}/chat/completions`);
    const startTime = Date.now();
    
    const response = await axios({
      method: 'POST',
      url: `${OPENCODE_API_BASE}/chat/completions`,
      data: opencodeRequest,
      headers: {
        'Authorization': `Bearer ${OPENCODE_API_KEY}`,
        'Content-Type': 'application/json',
        'Accept': stream ? 'text/event-stream' : 'application/json'
      },
      timeout: 180000,
      responseType: stream ? 'stream' : 'json',
      validateStatus: (status) => status < 500 // Chấp nhận cả lỗi 4xx để log
    });

    const endTime = Date.now();
    console.log(`⏱️ [${requestId}] Response time: ${endTime - startTime}ms`);
    console.log(`📊 [${requestId}] Response status: ${response.status}`);
    console.log(`📊 [${requestId}] Response headers:`, JSON.stringify(response.headers, null, 2));

    // Handle streaming
    if (stream) {
      console.log(`🌊 [${requestId}] Processing stream response`);
      
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      let chunkCount = 0;
      let fullContent = '';

      response.data.on('data', (chunk) => {
        chunkCount++;
        const chunkStr = chunk.toString();
        console.log(`📦 [${requestId}] Stream chunk ${chunkCount}:`, chunkStr.substring(0, 200) + (chunkStr.length > 200 ? '...' : ''));
        
        if (raw) {
          // Parse và lấy content
          const lines = chunkStr.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6);
              if (data !== '[DONE]') {
                try {
                  const parsed = JSON.parse(data);
                  const content = parsed.choices?.[0]?.delta?.content || '';
                  if (content) {
                    fullContent += content;
                    res.write(content);
                  }
                } catch (e) {
                  console.log(`⚠️ [${requestId}] Failed to parse chunk:`, e.message);
                }
              }
            }
          }
        } else {
          res.write(chunk);
        }
      });

      response.data.on('end', () => {
        console.log(`✅ [${requestId}] Stream ended. Total chunks: ${chunkCount}`);
        if (raw) {
          console.log(`📝 [${requestId}] Full content length: ${fullContent.length} characters`);
          console.log(`📝 [${requestId}] Full content preview:`, fullContent.substring(0, 500) + (fullContent.length > 500 ? '...' : ''));
        }
        res.end();
      });

      response.data.on('error', (err) => {
        console.error(`❌ [${requestId}] Stream Error:`, err.message);
        console.error(`❌ [${requestId}] Stream Error Stack:`, err.stack);
        if (!res.headersSent) {
          res.status(500).json({ 
            error: { 
              message: `Stream processing error: ${err.message}`,
              type: 'stream_error'
            } 
          });
        } else {
          res.end();
        }
      });

      return;
    }

    // Handle non-stream response
    console.log(`📦 [${requestId}] Response data:`, JSON.stringify(response.data, null, 2));

    // Check if response has choices
    if (!response.data || !response.data.choices || response.data.choices.length === 0) {
      console.log(`❌ [${requestId}] No choices in response`);
      console.log(`📦 [${requestId}] Full response:`, JSON.stringify(response.data, null, 2));
      return res.status(500).json({
        error: {
          message: 'No response choices from OpenCode.ai',
          type: 'api_error',
          details: response.data
        }
      });
    }

    // Lấy content từ response
    const content = response.data.choices[0]?.message?.content || '';
    console.log(`📝 [${requestId}] Content length: ${content.length} characters`);
    console.log(`📝 [${requestId}] Content preview:`, content.substring(0, 500) + (content.length > 500 ? '...' : ''));

    // Nếu raw=true, chỉ trả về content dạng text thuần
    if (raw) {
      console.log(`✅ [${requestId}] Returning raw content`);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(content);
    }

    // Transform to OpenAI format (non-stream)
    const openaiResponse = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model,
      choices: response.data.choices.map(choice => ({
        index: choice.index || 0,
        message: {
          role: choice.message?.role || 'assistant',
          content: content
        },
        finish_reason: choice.finish_reason || 'stop'
      })),
      usage: response.data.usage || {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0
      }
    };

    console.log(`✅ [${requestId}] Returning OpenAI format response`);
    res.json(openaiResponse);

  } catch (error) {
    console.error(`❌ [${requestId}] === ERROR ===`);
    console.error(`❌ [${requestId}] Error message:`, error.message);
    console.error(`❌ [${requestId}] Error stack:`, error.stack);
    
    if (error.response) {
      console.error(`❌ [${requestId}] Response status:`, error.response.status);
      console.error(`❌ [${requestId}] Response headers:`, JSON.stringify(error.response.headers, null, 2));
      
      if (error.response.data) {
        if (typeof error.response.data === 'string') {
          console.error(`❌ [${requestId}] Response data (string):`, error.response.data);
        } else if (typeof error.response.data.on === 'function') {
          // Stream error
          console.error(`❌ [${requestId}] Response is a stream`);
          let errorString = '';
          try {
            for await (const chunk of error.response.data) {
              errorString += chunk;
            }
            console.error(`❌ [${requestId}] Stream error data:`, errorString);
          } catch (e) {
            console.error(`❌ [${requestId}] Failed to read stream error:`, e.message);
          }
        } else {
          console.error(`❌ [${requestId}] Response data:`, JSON.stringify(error.response.data, null, 2));
        }
      }
    }

    if (error.request) {
      console.error(`❌ [${requestId}] No response received from OpenCode.ai`);
      console.error(`❌ [${requestId}] Request config:`, JSON.stringify({
        url: error.request?.path || error.request?.url,
        method: error.request?.method,
        headers: error.request?.headers
      }, null, 2));
    }

    let errorData = { 
      message: error.message || 'Internal server error', 
      type: 'proxy_error',
      details: error.response?.data || null
    };
    let status = error.response?.status || 500;

    res.status(status).json({
      error: {
        message: errorData.message,
        type: errorData.type,
        code: status,
        details: errorData.details
      }
    });
    
    console.log(`🔚 [${requestId}] === REQUEST ENDED WITH ERROR ===`);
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
  console.log(`❌ [404] ${req.method} ${req.url} - Endpoint not found`);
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