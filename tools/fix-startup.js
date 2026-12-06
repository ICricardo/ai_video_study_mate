/**
 * 兼容旧入口：重新生成开机自启脚本。
 * 真正的实现在 tools/set-startup.js，路径全部由环境变量推导，不含个人目录。
 */
const startup = require('./set-startup');

startup.enable();
console.log('written:', startup.STARTUP);
