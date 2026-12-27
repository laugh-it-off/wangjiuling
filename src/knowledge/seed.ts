import type { AppEntity } from './types.js'
import { decorateSeed } from './canonical.js'

/**
 * 内置种子：常见软件的别名 / 进程 / 可执行文件。
 * 别名里带拼音（weixin/wx），这样用户打英文或拼音也能认。
 */
export const SEED: AppEntity[] = [
  {
    id: 'wechat',
    relaunchNeedsLogin: true,
    tray: true,
    name: '微信',
    aliases: ['微信', 'wechat', 'weixin', 'wx', '绿色气泡', '微信电脑版', '微信pc版'],
    process: ['WeChat', 'Weixin'],
    windows: ['微信'],
    exe: 'C:\\Program Files\\Tencent\\WeChat\\WeChat.exe',
    source: 'seed'
  },
  {
    id: 'wecom',
    relaunchNeedsLogin: true,
    tray: true,
    name: '企业微信',
    aliases: ['企业微信', '企微', 'wecom', 'wxwork', 'qiyeweixin'],
    process: ['WXWork'],
    windows: ['企业微信'],
    exe: 'C:\\Program Files (x86)\\WXWork\\WXWork.exe',
    source: 'seed'
  },
  {
    id: 'qq',
    relaunchNeedsLogin: true,
    tray: true,
    name: 'QQ',
    aliases: ['qq', '腾讯qq', 'tencentqq'],
    process: ['QQ'],
    windows: ['QQ'],
    source: 'seed'
  },
  {
    id: 'tim',
    relaunchNeedsLogin: true,
    tray: true,
    name: 'TIM',
    aliases: ['tim', '腾讯tim'],
    process: ['TIM'],
    source: 'seed'
  },
  {
    id: 'dingtalk',
    relaunchNeedsLogin: true,
    tray: true,
    name: '钉钉',
    aliases: ['钉钉', 'dingtalk', 'dingding', 'dd'],
    process: ['DingTalk'],
    windows: ['钉钉'],
    source: 'seed'
  },
  {
    id: 'feishu',
    relaunchNeedsLogin: true,
    tray: true,
    name: '飞书',
    aliases: ['飞书', 'feishu', 'lark', 'feishu'],
    process: ['Feishu', 'Lark'],
    windows: ['飞书'],
    source: 'seed'
  },
  {
    id: 'wps',
    name: 'WPS',
    aliases: ['wps', '金山wps', '金山文档', 'wps office', '金山办公'],
    process: ['wps'],
    windows: ['WPS'],
    source: 'seed'
  },
  {
    id: 'word',
    name: 'Word',
    aliases: ['word', 'microsoft word', '文档'],
    process: ['WINWORD'],
    windows: ['Word'],
    source: 'seed'
  },
  {
    id: 'excel',
    name: 'Excel',
    aliases: ['excel', 'microsoft excel', '表格'],
    process: ['EXCEL'],
    windows: ['Excel'],
    source: 'seed'
  },
  {
    id: 'powerpoint',
    name: 'PowerPoint',
    aliases: ['ppt', 'powerpoint', '幻灯片'],
    process: ['POWERPNT'],
    windows: ['PowerPoint'],
    source: 'seed'
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    aliases: ['edge', '浏览器', '微软浏览器', 'msedge', 'microsoft edge', 'ms edge', 'edge浏览器', '微软edge'],
    process: ['msedge'],
    windows: ['Microsoft Edge'],
    source: 'seed'
  },
  {
    id: 'chrome',
    name: 'Chrome',
    aliases: ['chrome', '谷歌浏览器', '谷歌', 'google chrome', 'chrome浏览器', '谷歌chrome', 'chrome90'],
    process: ['chrome'],
    windows: ['Chrome'],
    source: 'seed'
  },
  {
    id: 'firefox',
    name: 'Firefox',
    aliases: ['firefox', '火狐', 'mozilla firefox', '火狐浏览器'],
    process: ['firefox'],
    source: 'seed'
  },
  {
    id: 'notepad',
    name: '记事本',
    aliases: ['记事本', 'notepad', 'jishiben'],
    process: ['Notepad', 'notepad'],
    windows: ['记事本', 'Notepad'],
    exe: 'C:\\Windows\\System32\\notepad.exe',
    singleInstance: true,
    source: 'seed'
  },
  {
    id: 'calc',
    name: '计算器',
    aliases: ['计算器', 'calc', 'calculator', 'jisuanqi'],
    process: ['CalculatorApp', 'calc'],
    windows: ['计算器'],
    exe: 'C:\\Windows\\System32\\calc.exe',
    source: 'seed'
  },
  {
    id: 'mspaint',
    name: '画图',
    aliases: ['画图', 'mspaint', 'paint', 'huatu'],
    process: ['mspaint'],
    windows: ['画图'],
    source: 'seed'
  },
  {
    id: 'explorer',
    name: '文件资源管理器',
    aliases: ['资源管理器', '文件管理器', 'explorer', 'folder', 'wenjian'],
    process: ['explorer'],
    windows: ['文件资源管理器', 'File Explorer'],
    source: 'seed'
  },
  {
    id: 'taskmgr',
    name: '任务管理器',
    aliases: ['任务管理器', 'taskmgr', 'renwu'],
    process: ['Taskmgr'],
    windows: ['任务管理器'],
    source: 'seed'
  },
  {
    id: 'control',
    name: '控制面板',
    aliases: ['控制面板', 'control', 'kongzhi'],
    process: ['control'],
    windows: ['控制面板'],
    source: 'seed'
  },
  {
    id: 'settings',
    name: '设置',
    aliases: ['设置', 'windows设置', 'settings', 'shezhi'],
    process: ['SystemSettings'],
    windows: ['设置'],
    source: 'seed'
  },
  {
    id: 'cmd',
    name: '命令提示符',
    aliases: ['cmd', '命令提示符', '命令行'],
    process: ['cmd', 'WindowsTerminal'],
    windows: ['命令提示符'],
    source: 'seed'
  },
  {
    id: 'powershell',
    name: 'PowerShell',
    aliases: ['powershell', 'ps'],
    process: ['powershell', 'pwsh', 'WindowsTerminal'],
    source: 'seed'
  },
  {
    id: 'vscode',
    name: 'Visual Studio Code',
    aliases: ['vscode', 'vs code', 'code', '编辑器', 'visual studio code', '代码编辑器'],
    process: ['Code'],
    windows: ['Visual Studio Code'],
    source: 'seed'
  },
  {
    id: 'typora',
    name: 'Typora',
    aliases: ['typora', 'markdown'],
    process: ['Typora'],
    source: 'seed'
  },
  {
    id: 'navicat',
    name: 'Navicat',
    aliases: ['navicat', '数据库工具'],
    process: ['navicat'],
    source: 'seed'
  },
  {
    id: 'fiddler',
    name: 'Fiddler',
    aliases: ['fiddler', '抓包'],
    process: ['Fiddler'],
    source: 'seed'
  },
  {
    id: 'cloudmusic',
    tray: true,
    name: '网易云音乐',
    aliases: ['网易云', '网易云音乐', 'cloudmusic', 'wangyiyun'],
    process: ['cloudmusic'],
    windows: ['网易云音乐'],
    source: 'seed'
  },
  {
    id: 'qqmusic',
    tray: true,
    name: 'QQ音乐',
    aliases: ['qq音乐', 'qqmusic'],
    process: ['QQMusic'],
    windows: ['QQ音乐'],
    source: 'seed'
  },
  {
    id: 'potplayer',
    name: 'PotPlayer',
    aliases: ['potplayer', '播放器'],
    process: ['PotPlayerMini64', 'PotPlayerMini'],
    source: 'seed'
  },
  {
    id: 'vlc',
    name: 'VLC',
    aliases: ['vlc', 'vlc播放器'],
    process: ['vlc'],
    source: 'seed'
  },
  {
    id: 'thunder',
    tray: true,
    name: '迅雷',
    aliases: ['迅雷', 'thunder', 'xunlei'],
    process: ['Thunder'],
    windows: ['迅雷'],
    source: 'seed'
  },
  {
    id: 'baidunetdisk',
    tray: true,
    name: '百度网盘',
    aliases: ['百度网盘', 'baidunetdisk', 'baidu'],
    process: ['BaiduNetdisk'],
    windows: ['百度网盘'],
    source: 'seed'
  },
  {
    id: 'sunlogin',
    tray: true,
    name: '向日葵',
    aliases: ['向日葵', 'sunlogin', '远程控制'],
    process: ['SunloginClient'],
    windows: ['向日葵'],
    source: 'seed'
  },
  {
    id: 'todesk',
    tray: true,
    name: 'ToDesk',
    aliases: ['todesk', '远程'],
    process: ['ToDesk'],
    windows: ['ToDesk'],
    source: 'seed'
  },
  {
    id: 'jianying',
    name: '剪映',
    aliases: ['剪映', 'jianying', 'capcut'],
    process: ['JianyingPro'],
    windows: ['剪映'],
    source: 'seed'
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    aliases: ['b站', '哔哩哔哩', 'bilibili', 'bili'],
    process: ['bilibili'],
    windows: ['哔哩哔哩'],
    source: 'seed'
  },
  {
    id: 'steam',
    tray: true,
    name: 'Steam',
    aliases: ['steam', '蒸汽平台'],
    process: ['steam'],
    windows: ['Steam'],
    source: 'seed'
  },
  {
    id: 'postman',
    name: 'Postman',
    aliases: ['postman', '接口测试', '接口调试', '接口工具'],
    process: ['Postman'],
    windows: ['Postman'],
    source: 'seed'
  },
  {
    id: '7zip',
    name: '7-Zip',
    aliases: ['7zip', '7-zip', '7z', '7zfm'],
    process: ['7zFM', '7zG'],
    source: 'seed'
  },
  {
    id: 'winrar',
    name: 'WinRAR',
    aliases: ['winrar', 'rar', 'winrar压缩'],
    process: ['WinRAR'],
    source: 'seed'
  },
  {
    id: 'bandizip',
    name: 'Bandizip',
    aliases: ['bandizip', 'bandi'],
    process: ['Bandizip'],
    source: 'seed'
  },
  {
    id: 'everything',
    name: 'Everything',
    aliases: ['everything', '文件搜索', '搜索工具'],
    process: ['Everything'],
    source: 'seed'
  },
  {
    id: 'obs',
    name: 'OBS Studio',
    aliases: ['obs', 'obs studio', 'obs64'],
    process: ['obs64', 'obs32'],
    source: 'seed'
  },
  {
    id: 'tencentmeeting',
    tray: true,
    name: '腾讯会议',
    aliases: ['腾讯会议', 'tencent meeting', 'voov', 'wemeet', '会议软件'],
    process: ['wemeetapp'],
    windows: ['腾讯会议'],
    source: 'seed'
  },
  {
    id: 'zoom',
    name: 'Zoom',
    aliases: ['zoom', 'zoom会议'],
    process: ['Zoom'],
    windows: ['Zoom'],
    source: 'seed'
  },
  {
    id: 'aliyundrive',
    tray: true,
    name: '阿里云盘',
    aliases: ['阿里云盘', 'aliyundrive', '阿里网盘'],
    process: ['aDrive'],
    windows: ['阿里云盘'],
    source: 'seed'
  },
  {
    id: 'quark',
    name: '夸克',
    aliases: ['夸克', '夸克浏览器', 'quark'],
    process: ['Quark'],
    source: 'seed'
  },
  {
    id: 'douyin',
    name: '抖音',
    aliases: ['抖音', 'douyin', 'tiktok'],
    process: ['douyin'],
    windows: ['抖音'],
    source: 'seed'
  },
  {
    id: 'sogouinput',
    tray: true,
    name: '搜狗输入法',
    aliases: ['搜狗输入法', '搜狗拼音', 'sogou input', 'sogou'],
    source: 'seed'
  },
  {
    id: 'huorong',
    name: '火绒',
    aliases: ['火绒', '火绒安全', 'huorong'],
    source: 'seed'
  },
  {
    id: '360safe',
    name: '360安全卫士',
    aliases: ['360安全卫士', '360卫士', '360 total security'],
    process: ['360Tray', '360Safe'],
    source: 'seed'
  },
  {
    id: 'tencentpcmanager',
    name: '腾讯电脑管家',
    aliases: ['腾讯电脑管家', '电脑管家', 'qq电脑管家'],
    process: ['QQPCTray'],
    source: 'seed'
  },
  {
    id: 'notion',
    name: 'Notion',
    aliases: ['notion'],
    process: ['Notion'],
    windows: ['Notion'],
    source: 'seed'
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    aliases: ['obsidian', '黑曜石笔记'],
    process: ['Obsidian'],
    windows: ['Obsidian'],
    source: 'seed'
  },
  {
    id: 'xmind',
    name: 'XMind',
    aliases: ['xmind', '思维导图'],
    process: ['XMind'],
    windows: ['XMind'],
    source: 'seed'
  },
  {
    id: 'ticktick',
    name: '滴答清单',
    aliases: ['滴答清单', 'ticktick'],
    process: ['TickTick'],
    windows: ['滴答清单'],
    source: 'seed'
  },
  {
    id: 'wegame',
    tray: true,
    name: 'WeGame',
    aliases: ['wegame', '腾讯游戏平台'],
    process: ['wegame', 'WeGame'],
    windows: ['WeGame'],
    source: 'seed'
  },
  {
    id: 'clashverge',
    tray: true,
    name: 'Clash Verge',
    aliases: ['clash', 'clash verge', 'clashverge', '代理工具'],
    process: ['clash-verge'],
    windows: ['Clash Verge'],
    source: 'seed'
  },
  {
    id: 'teamviewer',
    name: 'TeamViewer',
    aliases: ['teamviewer'],
    process: ['TeamViewer'],
    windows: ['TeamViewer'],
    source: 'seed'
  },
  {
    id: 'anydesk',
    name: 'AnyDesk',
    aliases: ['anydesk'],
    process: ['AnyDesk'],
    windows: ['AnyDesk'],
    source: 'seed'
  },
  {
    id: 'qqbrowser',
    name: 'QQ浏览器',
    aliases: ['qq浏览器', 'qqbrowser'],
    process: ['QQBrowser'],
    windows: ['QQ浏览器'],
    source: 'seed'
  }
]

for (const app of SEED) Object.assign(app, decorateSeed(app))

// 网页应用独立于浏览器：运行宿主是浏览器，但任务目标和知识库都挂网页应用自己的 id。
SEED.push(
  ...[
    {
      id: 'bilibili-web',
      name: '哔哩哔哩网页版',
      aliases: ['哔哩哔哩网页版', 'b站网页版', 'bilibili网页版', 'bilibili.com'],
      type: 'web' as const,
      urls: ['https://www.bilibili.com'],
      hosts: ['edge', 'chrome', 'firefox', 'qqbrowser', 'quark'],
      source: 'seed' as const
    },
    {
      id: 'deepseek-web',
      name: 'DeepSeek 网页版',
      aliases: ['deepseek网页版', 'deepseek chat', 'deepseek聊天', 'chat.deepseek.com'],
      type: 'web' as const,
      urls: ['https://chat.deepseek.com'],
      hosts: ['edge', 'chrome', 'firefox', 'qqbrowser', 'quark'],
      source: 'seed' as const
    },
    {
      id: 'douyin-web',
      name: '抖音网页版',
      aliases: ['抖音网页版', 'douyin网页版', 'douyin.com'],
      type: 'web' as const,
      urls: ['https://www.douyin.com'],
      hosts: ['edge', 'chrome', 'firefox', 'qqbrowser', 'quark'],
      source: 'seed' as const
    }
  ].map(decorateSeed)
)

// 游戏独立于启动器：WeGame 是应用，英雄联盟才是游戏目标。
SEED.push(
  decorateSeed({
    id: 'lol',
    name: '英雄联盟',
    aliases: ['英雄联盟', 'lol', 'league of legends', '英雄联盟wegame版'],
    process: ['LeagueClientUx', 'LeagueClient', 'League of Legends'],
    windows: ['League of Legends'],
    hosts: ['wegame'],
    type: 'game',
    source: 'seed'
  })
)
