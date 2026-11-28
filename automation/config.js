/* ============================================================
 * 服务配置
 * 生成引擎优先级：云端大模型(可选) > DSH(本地账号，免费) > 规则模板
 * 换机器 / 给别人用时，通常只需要改 dsh.cliPath 或保持 enabled:false
 * ============================================================ */
module.exports = {
  // 本地服务端口；启动后访问 http://localhost:<port> 即是工作台
  port: 8787,

  // 启动后自动打开浏览器
  openBrowser: true,

  // 云端大模型（可选，需 API Key）
  llm: {
    enabled: false,
    apiBase: '',
    apiKey: '',
    model: '',
    temperature: 0.7
  },

  // 本地 DSH（DeepSeek Harness）——不需要 API Key，用本机登录的 DeepSeek 账号
  // 找不到该路径时会自动降级为规则模板，不影响使用
  dsh: {
    enabled: true,
    cliPath: '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    profile: 'headless',
    patchPath: __dirname + '/dsh-route.yml',
    timeoutMs: 120000
  },

  corsOrigin: '*'
};
