// Which AI service the app uses (Ask Penny and the parts receipt reader).
// OmniRoute first (OMNI_API_KEY; routes to free models), OpenAI only when OmniRoute isn't set up (OPENAI_API_KEY).
// AI_PROVIDER=openai forces OpenAI.
//   OMNI_API_URL   default https://omniroute.turtlelogisticsllc.com/v1/chat/completions
//   OMNI_MODEL     text model for Penny (default auto/best-text); PENNY_MODEL overrides it for Penny
//   OMNI_VISION_MODEL  model that can read receipt photos (default auto/vision:free); PARTS_AI_MODEL overrides it
const clean = v => String(v || '').trim().replace(/^["']+|["']+$/g, '').replace(/^Bearer\s+/i, '').trim();

function aiConfig({ vision = false, model } = {}) {
  const omniKey = clean(process.env.OMNI_API_KEY), openaiKey = clean(process.env.OPENAI_API_KEY);
  const forceOpenai = /^openai$/i.test(String(process.env.AI_PROVIDER || '').trim()) && openaiKey;
  if (omniKey && !forceOpenai) return {
    name: 'OmniRoute', key: omniKey, openai: false,
    url: process.env.OMNI_API_URL || 'https://omniroute.turtlelogisticsllc.com/v1/chat/completions',
    model: model || (vision ? process.env.OMNI_VISION_MODEL || 'auto/vision:free' : process.env.OMNI_MODEL || 'auto/best-text'),
  };
  if (openaiKey) return { name: 'OpenAI', key: openaiKey, openai: true, url: 'https://api.openai.com/v1/chat/completions', model: model || 'gpt-4o-mini' };
  return null;
}

module.exports = { aiConfig };
