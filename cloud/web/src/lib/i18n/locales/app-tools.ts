// `appTools` namespace: user workspace live / wallet / account pages
// (routes/app/live.tsx, wallet.tsx, account.tsx).
export const appToolsEn = {
  appTools: {
    wallet: {
      title: "Wallet",
      subtitle: "Check your balance, redeem top-up codes, and track every analysis charge.",
      balanceLabel: "Current balance",
      priceLabel: "Price per question",
      canAnalyzeLabel: "Analyses left",
      canAnalyze: "~{count} questions",
      infoTitle: "How to top up",
      infoStep1: "Ask an administrator for a redeem code.",
      infoStep2: "Enter the code on the left and submit.",
      infoStep3: "Your balance updates instantly — keep analyzing right away.",
    },
    account: {
      title: "Account",
      subtitle: "Manage your profile, login security, and signed-in devices.",
      tabs: {
        profile: "Profile",
        security: "Security",
        sessions: "Devices",
      },
      sessionsTitle: "Signed-in devices",
      sessionsSubtitle: "Review and sign out devices currently logged into your account.",
      sessionsEmpty: "No signed-in devices",
      revoke: "Sign out",
      revokedToast: "Device signed out",
    },
  },
};

export const appToolsZh: typeof appToolsEn = {
  appTools: {
    wallet: {
      title: "钱包",
      subtitle: "查看余额、兑换充值码，追踪每一次解析扣费。",
      balanceLabel: "当前余额",
      priceLabel: "每题单价",
      canAnalyzeLabel: "可解析题数",
      canAnalyze: "约 {count} 题",
      infoTitle: "如何充值",
      infoStep1: "向管理员获取兑换码。",
      infoStep2: "在左侧输入兑换码并提交。",
      infoStep3: "余额实时到账，可立即继续解析。",
    },
    account: {
      title: "账户",
      subtitle: "管理你的资料、登录安全与已登录设备。",
      tabs: {
        profile: "资料",
        security: "安全",
        sessions: "登录设备",
      },
      sessionsTitle: "登录设备",
      sessionsSubtitle: "查看并下线当前登录到你账户的设备。",
      sessionsEmpty: "暂无登录设备",
      revoke: "下线",
      revokedToast: "已下线该设备",
    },
  },
};
