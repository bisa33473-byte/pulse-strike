# V8 Alpha 2 自检
13 组 tests/*.cjs 通过。最后调整了文字时间表、终局自动行军、视图终局识别，复测教程与预览。第10章包含连续5次实际下单，终局界面检查393×852、320×568、844×390、1280×800。独立场景验证两轮预警、37→14连通性、强制转移、扣血、不可达、石垒挡弹、预判拆墙、浓烟、雨水与传播上限。
安卓 APK 通过 v2/v3 签名检查。局域网测试使用提取的 Java HTTP 处理器与 APK 内规则，Node 替代系统 WebView，回环网络模拟三名手机浏览器玩家。云端测试使用模拟后端。未在真实安卓和 iOS 设备上实测。
## 自由混战模拟
固定种子，关闭机缘，每种人数和节奏20局。avg 为回合均值，finals 为进入终局的局数，fall 为当轮存活且被转移的人次。draws 仅统计到达硬上限的平局，不含同归于尽。本轮没有测人与人胜率、环境致死占比或机缘平衡，不能直接据此判断真人体验。
waves, connectivity, relocation, damage, paths OK
{
  pace: 'quick',
  n: 2,
  runs: 20,
  avg: 27.7,
  finals: 20,
  fall: 0,
  draws: 0
}
{
  pace: 'quick',
  n: 3,
  runs: 20,
  avg: 30.1,
  finals: 20,
  fall: 0,
  draws: 0
}
{
  pace: 'quick',
  n: 4,
  runs: 20,
  avg: 30.8,
  finals: 20,
  fall: 1,
  draws: 0
}
{
  pace: 'quick',
  n: 6,
  runs: 20,
  avg: 31.35,
  finals: 20,
  fall: 1,
  draws: 0
}
{
  pace: 'hunt',
  n: 2,
  runs: 20,
  avg: 48.4,
  finals: 14,
  fall: 0,
  draws: 0
}
{
  pace: 'hunt',
  n: 3,
  runs: 20,
  avg: 59.4,
  finals: 19,
  fall: 0,
  draws: 0
}
{
  pace: 'hunt',
  n: 4,
  runs: 20,
  avg: 57.75,
  finals: 20,
  fall: 0,
  draws: 0
}
{
  pace: 'hunt',
  n: 6,
  runs: 20,
  avg: 59.2,
  finals: 19,
  fall: 0,
  draws: 0
}
