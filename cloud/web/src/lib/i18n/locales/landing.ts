// `landing` namespace: public marketing homepage (routes/index.tsx).
// `en` is canonical; `zh` is typed against it so keys stay in sync.
export const landingEn = {
  landing: {
    nav: {
      brandFallback: "GetTopic",
      features: "Features",
      howItWorks: "How it works",
      demo: "Demo",
      pricing: "Pricing",
      install: "Install",
      faq: "FAQ",
      login: "Sign in",
      register: "Sign up free",
      workspace: "Go to workspace",
      console: "Admin console",
      menuOpen: "Open menu",
      menuClose: "Close menu",
    },
    hero: {
      badge: "AI cloud parsing · pay per question",
      title: "Turn every question on a quiz page into your own cloud exam room — in one click",
      subtitle:
        "GetTopic is a browser plugin plus a cloud service: click once on any quiz page and AI detects and extracts the questions straight into your personal exam room, with remote live-answering support built in.",
      ctaPrimary: "Sign up free and get started",
      ctaSecondary: "Install the browser plugin",
      ctaDownload: "Download the plugin",
    },
    demo: {
      badge: "Product demo",
      title: "See it in action",
      subtitle:
        "A real quiz page on the left, GetTopic on the right: click sync, watch the questions land in your exam room, then answer remotely from the workspace.",
      play: "Play demo",
      duration: "1 min 23 s",
      dialogTitle: "GetTopic product demo",
      dialogDescription: "Sync a quiz page and answer it remotely from the workspace.",
      unsupported: "Your browser cannot play this video.",
    },
    mockup: {
      windowTitle: "quiz.example.com",
      badgeQuiz: "Online quiz · Question 3",
      stem: "Which of the following is a characteristic of TCP?",
      optionA: "Connection-oriented",
      optionB: "No ordering guarantee",
      optionC: "No congestion control",
      optionD: "Broadcast-based",
      syncButton: "Sync to GetTopic",
      toastSynced: "Synced · 12 questions",
      toastPrice: "¥1.20 this run · ¥28.80 balance",
    },
    steps: {
      title: "Three steps to get started",
      subtitle: "From install to synced questions in a few minutes",
      step1Title: "Install the plugin and sign in",
      step1Desc: "Load the plugin in Chrome or Edge and sign in with your GetTopic account",
      step2Title: "Choose or create an exam room",
      step2Desc: "Exam rooms file away your questions — switch or create one anytime in the plugin settings",
      step3Title: "Open a quiz page and click sync",
      step3Desc: "AI detects whether the page is a quiz and extracts every question straight into your exam room",
    },
    features: {
      title: "One plugin, the whole flow from extraction to answering",
      subtitle: "Everything belongs to your own account — only you can see your data",
      items: {
        aiExtract: {
          title: "AI detection & extraction",
          desc: "The cloud model detects quiz pages and structures the stem, options, and reference answers automatically",
        },
        screenshot: {
          title: "Full-page screenshot archive",
          desc: "Every extraction is archived with a full-page screenshot, so you can check the original layout later",
        },
        examBank: {
          title: "Exam room library & export",
          desc: "Questions are grouped by exam room with search, bulk delete, and one-click export to Excel",
        },
        live: {
          title: "Live remote answering",
          desc: "Connect to a plugin session from the web app to push answers or flip pages remotely",
        },
        copy: {
          title: "One-click copy",
          desc: "Copy any stem or option instantly to paste into a search engine or a notes app",
        },
        ownership: {
          title: "Your data, your account",
          desc: "Exam rooms, questions, and connections all belong to your account and stay invisible to other users",
        },
      },
    },
    pricing: {
      title: "Billed per extracted question",
      subtitle: "No subscription, no minimum spend — pay only for what you use",
      unit: "/ question",
      points: {
        noCharge: "Non-quiz pages or pages with no detected questions are never charged",
        thresholdStart:
          "Start an analysis once your balance covers the price; you're charged for the exact number of questions extracted",
        freeSignup: "Free to sign up — no payment method required",
        redeem: "Top up with redeem codes, credited to your balance instantly",
      },
      cta: "Sign up free",
      plans: {
        title: "Or save more with a plan",
        save: "Save {percent}%",
        questions: "~{count} questions",
        cta: "Sign up free",
      },
    },
    install: {
      title: "Install the browser plugin",
      subtitle: "The plugin currently loads in developer mode — under two minutes to install",
      step1: "Download or build the plugin to get an .output/chrome-mv3 folder",
      step1Download: "Download the plugin package below and unzip it into a folder",
      step2: "Open chrome://extensions in Chrome or Edge and enable Developer mode",
      step3: "Click \"Load unpacked\" and select the .output/chrome-mv3 folder",
      step3Download: "Click \"Load unpacked\" and select the unzipped folder",
      downloadLabel: "Latest plugin package",
      download: "Download",
      version: "v{version}",
      updatedAt: "Updated {date}",
    },
    faq: {
      title: "Frequently asked questions",
      items: {
        ownership: {
          q: "Can other people see my questions?",
          a: "No. Exam rooms, questions, and live connections all belong to your own account; other regular users can never see them, and admins only access them for support.",
        },
        pricing: {
          q: "How is billing calculated?",
          a: "Each analysis charges the number of questions actually extracted times the current price; non-quiz pages or pages with no detected questions are never charged. A low balance blocks new analyses, but an analysis already in progress may push the balance negative.",
        },
        recharge: {
          q: "How do I top up?",
          a: "Top-ups currently use redeem codes: get a code, then enter it on the plugin's settings page or in the web app to credit your balance instantly.",
        },
        live: {
          q: "How does live remote answering work?",
          a: "Opening a question in the plugin creates a live session; pick that session on the web app's Live Answering page to push answers or flip pages remotely.",
        },
        browsers: {
          q: "Which browsers are supported?",
          a: "Any Chromium-based browser with Manifest V3 support, such as Chrome or Edge.",
        },
      },
    },
    footer: {
      tagline: "AI-powered cloud question extraction and collaborative answering",
      login: "Sign in",
      register: "Sign up free",
      workspace: "Go to workspace",
      rights: "© {year} GetTopic. All rights reserved.",
    },
  },
};

export const landingZh: typeof landingEn = {
  landing: {
    nav: {
      brandFallback: "GetTopic",
      features: "功能",
      howItWorks: "使用流程",
      demo: "演示",
      pricing: "定价",
      install: "安装插件",
      faq: "常见问题",
      login: "登录",
      register: "免费注册",
      workspace: "进入工作台",
      console: "管理控制台",
      menuOpen: "打开菜单",
      menuClose: "关闭菜单",
    },
    hero: {
      badge: "AI 云端解析 · 按题计费",
      title: "把答题网页上的每一道题，一键搬进你自己的云端考场",
      subtitle:
        "GetTopic 是一款浏览器插件加云端服务：在任意答题页点一下，AI 自动判断并抽取题目，存进你自己的考场，还能在网页端远程协助作答。",
      ctaPrimary: "免费注册，开始使用",
      ctaSecondary: "安装浏览器插件",
      ctaDownload: "下载浏览器插件",
    },
    demo: {
      badge: "功能演示",
      title: "看看它是怎么工作的",
      subtitle:
        "左边是真实的答题页，右边是 GetTopic：点一下同步，题目实时进入你的考场，再从工作台远程作答。",
      play: "播放演示",
      duration: "1 分 23 秒",
      dialogTitle: "GetTopic 功能演示",
      dialogDescription: "同步答题页，并从工作台远程作答。",
      unsupported: "当前浏览器无法播放该视频。",
    },
    mockup: {
      windowTitle: "quiz.example.com",
      badgeQuiz: "在线测验 · 第 3 题",
      stem: "下列哪一项属于 TCP 协议的特征？",
      optionA: "面向连接",
      optionB: "不保证顺序",
      optionC: "无拥塞控制",
      optionD: "基于广播",
      syncButton: "同步到 GetTopic",
      toastSynced: "已同步 · 共 12 题",
      toastPrice: "本次 ¥1.20 · 余额 ¥28.80",
    },
    steps: {
      title: "三步开始使用",
      subtitle: "从安装插件到题目同步，几分钟内即可完成",
      step1Title: "安装插件并登录",
      step1Desc: "在 Chrome 或 Edge 中加载插件，使用你的 GetTopic 账号登录",
      step2Title: "选择或新建考场",
      step2Desc: "考场用来归档你的题目，插件设置里可随时切换或新建",
      step3Title: "打开答题页，点一下同步",
      step3Desc: "AI 自动判断当前页面是否为答题页，并把题目抽取、存入你的考场",
    },
    features: {
      title: "一款插件，覆盖从抽题到答题的全流程",
      subtitle: "所有功能都归属于你自己的账户，数据只有你能看到",
      items: {
        aiExtract: {
          title: "AI 自动判定与抽题",
          desc: "云端大模型自动识别当前页面是否为答题页，并结构化抽取题干、选项与参考答案",
        },
        screenshot: {
          title: "整页截图存档",
          desc: "抽题的同时保存整页截图，方便日后核对原题与排版",
        },
        examBank: {
          title: "考场题库与导出",
          desc: "题目按考场归类，支持在线检索、批量删除，并一键导出为 Excel",
        },
        live: {
          title: "实时远程协助作答",
          desc: "在网页端连接插件会话，实时下发答案、远程翻页，协助他人作答",
        },
        copy: {
          title: "一键复制题目",
          desc: "题干、选项一键复制，方便粘贴到搜索引擎或笔记软件",
        },
        ownership: {
          title: "数据归属本人",
          desc: "考场、题目与连接均归属你的账户，其他普通用户彼此不可见",
        },
      },
    },
    pricing: {
      title: "按抽到的题数计费",
      subtitle: "不设月费、不设门槛，用多少扣多少",
      unit: "/ 题",
      points: {
        noCharge: "非答题页或未抽取到题目，不扣费",
        thresholdStart: "余额覆盖单价即可发起解析，按实际抽题数量扣费",
        freeSignup: "免费注册即可使用，无需绑定支付方式",
        redeem: "充值通过兑换码完成，兑换后立即到账",
      },
      cta: "免费注册",
      plans: {
        title: "或选择套餐，更划算",
        save: "省 {percent}%",
        questions: "约 {count} 题",
        cta: "免费注册",
      },
    },
    install: {
      title: "安装浏览器插件",
      subtitle: "插件当前以开发者模式加载，两分钟内即可完成安装",
      step1: "下载或自行构建插件产物，得到 .output/chrome-mv3 目录",
      step1Download: "在下方下载插件安装包并解压，得到扩展目录",
      step2: "在 Chrome 或 Edge 地址栏打开 chrome://extensions，开启右上角「开发者模式」",
      step3: "点击「加载已解压的扩展程序」，选择 .output/chrome-mv3 目录",
      step3Download: "点击「加载已解压的扩展程序」，选择解压后的目录",
      downloadLabel: "最新插件安装包",
      download: "下载",
      version: "v{version}",
      updatedAt: "更新于 {date}",
    },
    faq: {
      title: "常见问题",
      items: {
        ownership: {
          q: "我的题目会被其他人看到吗？",
          a: "不会。考场、题目与实时连接都归属于你自己的账户，其他普通用户彼此不可见，管理员仅在运维排查时可以访问。",
        },
        pricing: {
          q: "计费是怎么算的？",
          a: "每次解析按实际抽取到的题目数量乘以当前单价扣费；非答题页或没有识别到题目不扣费。余额不足单价时无法发起新的解析，但已发起的解析允许把余额扣至负数。",
        },
        recharge: {
          q: "怎么充值？",
          a: "目前通过兑换码充值：获取兑换码后，在插件设置页或网页端输入即可立即到账。",
        },
        live: {
          q: "远程协助作答是怎么用的？",
          a: "在插件里打开某道题时会创建一个实时会话，你可以在网页端「实时答题」页选中该会话，直接下发答案或让插件远程翻页。",
        },
        browsers: {
          q: "支持哪些浏览器？",
          a: "目前支持 Chrome、Edge 等基于 Chromium 且支持 Manifest V3 的浏览器。",
        },
      },
    },
    footer: {
      tagline: "AI 驱动的云端抽题与协作答题工具",
      login: "登录",
      register: "免费注册",
      workspace: "进入工作台",
      rights: "© {year} GetTopic 保留所有权利。",
    },
  },
};
