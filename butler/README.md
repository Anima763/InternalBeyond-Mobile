# IB 管家：关掉 IB 也能叫醒 TA

管家是一个跑在你自己 Cloudflare 账号里的小程序，不需要 VPS。到了你设的时间，它带着 IB 同步来的资料去调用 TA 的 API，由 TA 决定要不要联系你：

- **不联系**：不通知你，在聊天里留一行小记录；TA 想留一句话的话也写在那里。
- **联系**：推送到手机，下次打开 IB 时消息进入聊天。
- **技术故障**：最多试 3 次，如实记成技术故障，不会编一条消息出来，也不会说成是 TA 选择沉默。

## 安装

1. 在 IB 的 API → Presence → 管家，点「生成并复制」得到管家密码。
2. 点下面的按钮，登录 Cloudflare，把密码粘贴到 `BUTLER_TOKEN`，其余保持默认，部署。

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Anima763/InternalBeyond-Mobile/tree/main/butler)
3. 把部署后得到的 `https://….workers.dev` 地址填进「管家地址」，选好 TA 和时间，点「保存并同步」。
4. 点「开启手机通知」，应收到一条管家的测试通知；再点「现在叫醒一次」。

iPhone 只有从主屏幕图标打开的 IB 才能收推送。主屏幕版和 Safari 里的数据不互通，换过去之前先导出备份，再到主屏幕版里导入。

## 要知道的

- TA 看到的是最近一次同步的资料；你几天没开 IB，TA 看到的就是几天前的情况。提示词里会如实告诉 TA 资料是多久前的。
- API Key、人设、记忆摘录和最近 20 条主线聊天会存到你的 Cloudflare KV，先用管家密码加密。话题频道的内容不上传。
- 管家密码和 API Key 不要写进仓库。
- 在 IB 里关掉管家会删除云端资料。

## 开发

`npm test` 跑测试（不联网）。应用一侧的代码在 `../ib-butler.js`，推送接收在 `../ib-sw.js`。
