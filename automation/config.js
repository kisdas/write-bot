/* ============================================================
 * 服务配置与生成引擎开关
 * 生成引擎优先级：DSH（本地免费，走你的登录账号） > 规则模板
 * 如以后拿到云端大模型 key，也可把 llm 打开，优先级放最前。
 * ============================================================ */
module.exports = {
  // 本地服务端口（HTML 页面通过 http://localhost:8787 调用）
  port: 8787,

  // 云端大模型（可选，需 API Key）
  llm: {
    enabled: false,
    apiBase: '',
    apiKey: '',
    model: '',
    temperature: 0.7
  },

  // 本地 DSH（DeepSeek Harness）——不需要 API Key，使用本机登录账号
  dsh: {
    enabled: true,
    cliPath: '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    profile: 'headless',
    patchPath: __dirname + '/dsh-route.yml',
    timeoutMs: 120000       // 单次生成最长等待，超时则回退规则模板
  },

  corsOrigin: '*'
};
