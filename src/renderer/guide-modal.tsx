import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, BookOpen, Boxes, Cable, Check, CircleHelp, Clapperboard, Film, FolderOpen, History, Layers3, Settings2, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { Modal } from './ui';

export function HelpTip({ text, onClick, label = '查看说明' }: { text: string; onClick?: () => void; label?: string }) {
  return <button
    type="button"
    className="icon-button"
    title={text}
    aria-label={label + '：' + text}
    onClick={onClick ?? (() => toast.info(text, { duration: 6500 }))}
    style={{ opacity: 0.78 }}
  >
    <CircleHelp size={14}/>
  </button>;
}

const wizardSteps = [
  {
    id: 'welcome',
    badge: '概览',
    icon: Sparkles,
    title: '欢迎使用 AI 视频工作台',
    subtitle: '专为短剧 AI 生视频（Seedance 2.5 / HappyWan / Wan 3.0）打造的本地一体化生产工作台',
    highlights: [
      { icon: Zap, title: '极致省额度架构', desc: '目录监听、资产归类、整剧剧本切分、画布状态同步与视频播放全部由本地代码/MCP 直连完成（0 CLI 额度），CLI 只花在核心分镜出词上。' },
      { icon: ShieldCheck, title: '生产级防御保障', desc: '4 层防重复上传锁（含 20MB 大图自动压缩防 413）、严格禁止覆盖旧视频窗口、本地隐藏与远端删除彻底分离。' },
      { icon: Layers3, title: '全链路闭环', desc: '左侧管资产剧本 → 中间填词并发提交（最高 20 并发）→ 右侧智能体出词 + 零额度实时审片与批量下载。' },
    ],
  },
  {
    id: 'connect',
    badge: '接入引擎',
    icon: Cable,
    title: '接入出词 CLI 与 DramaTV 画布 MCP',
    subtitle: '仅需 2 分钟完成一次配置，后续长期自动保持连接',
    bullets: [
      '出词引擎：进入「设置中心 → 引擎与连接」，可使用本机已登录的 Antigravity CLI / Codex CLI，或添加任意 OpenAI / Anthropic / Gemini 兼容 API。',
      '一键配置画布 MCP：进入「设置中心 → MCP 服务器 → 粘贴官方提示词一键添加 MCP」，直接粘贴官方配置 JSON、URL 或命令即可 0 额度本地提取，保存后自动拉起浏览器完成 OAuth 网页授权。',
      '代理兼容：如本机使用代理或 Clash TUN 模式，在「环境与网络」点击「一键读取 Windows 系统代理」即可同时打通 MCP 与视频流预览。',
    ],
  },
  {
    id: 'project',
    badge: '工程剧本',
    icon: FolderOpen,
    title: '绑定本地工程与一次性导入整剧剧本',
    subtitle: '只认 EPXX/资产，整剧剧本传一次即绑定全部分集',
    bullets: [
      '点击顶部「绑定本地工程」选择短剧根目录；工作台会自动识别 EP01 / 第1集 下的「资产」目录，自动忽略剪辑工程与 EP05-S1-xxx 等剪辑素材目录。',
      '切换到左侧「本集剧本」→ 点「上传整剧剧本」，本地代码毫秒级按 第X集 / EPXX 自动切分绑定全集（0 CLI 额度）；单集可随时用「覆盖本集子剧本」单独替换。',
      '剧本阅读区自带可展开的「承接上一集尾声 / 衔接下一集开场」，不同分集剧情不再割裂。',
    ],
    tree: `我的短剧工程/
├── 资产/                 ← （可选）全剧通用角色 / 道具 / 音色
├── EP01/
│   ├── 资产/             ← ✅ 自动监听并按 16:9 完整缩略图展示
│   ├── 工程/             ← ⏭ 自动忽略（剪辑工程）
│   └── 素材/             ← ⏭ 自动忽略（剪辑素材）
└── EP02/
    └── 资产/             ← ✅ 拖入新图自动刷新归类`,
  },
  {
    id: 'generate',
    badge: '上传生成',
    icon: Clapperboard,
    title: '防重上传资产 · 预设记忆 · 20 并发开新窗生成',
    subtitle: '支持逐段填完立刻提交，也支持一键勾选多段批量并发齐发',
    bullets: [
      '匹配分集画布：点左侧栏「MCP 历史画布」选择项目并「一键匹配全部分集画布」；左侧资产库支持单栏「全选本栏」并自动批量防重上传（已上传自动复用，绝不传重）。',
      '永久记住生视频预设：在镜头卡片下方选择模型（如 Seedance 2.5 4–30s、HappyWan 2–45s）、输入模式、画幅、画质、时长与音频开关，自动保存下次直接复用。',
      '逐段秒发 & 批量并发：点「确认生成视频」立刻发到画布新开窗口（最高 20 并发不排队，绝不篡改旧窗口）；或点镜头顶部「批量并发」一次勾选最多 20 段齐发。',
    ],
  },
  {
    id: 'review',
    badge: '审片下载',
    icon: Film,
    title: '实时审片、画布整理与多选批量下载',
    subtitle: '横/竖屏视频自动适配，选中成片一键保存到桌面或指定目录',
    bullets: [
      '零额度实时看片：右侧「视频预览 → 网站片段」每 8 秒自动同步生成中与已完成视频，播放器自动识别竖屏（9:16）与横屏（16:9），支持「竖排列表 / 卡片网格」双视图切换。',
      '多选批量下载：点「多选下载」勾选任意多条视频，一键「下载到桌面」或「选文件夹」批量保存 MP4。',
      '画布整理与权限边界：工具栏支持「整理画布（按连线拓扑排版）」与「按镜分组（自动框入 镜01 等分组）」；注：当前 DramaTV 官方 MCP 未开放删除节点接口，彻底删除画布节点请点顶栏「网页端」操作。',
    ],
  },
] as const;

export function WorkbenchGuide({ onClose, onSettings, onMcp, onBind, onHistory }: {
  onClose(): void;
  onSettings(): void;
  onMcp(): void;
  onBind(): void;
  onHistory(): void;
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const reduced = useReducedMotion();
  const current = wizardSteps[stepIndex];
  const Icon = current.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === wizardSteps.length - 1;

  return <Modal title="AI 视频工作台 · 新手引导向导" onClose={onClose} wide>
    <div className="dialog-body wizard-shell">
      <nav className="wizard-stepper" aria-label="向导步骤">
        {wizardSteps.map((step, idx) => (
          <button type="button" key={step.id} className={'wizard-step-pill ' + (idx === stepIndex ? 'active' : idx < stepIndex ? 'done' : '')}
            onClick={() => setStepIndex(idx)}>
            <i>{idx < stepIndex ? <Check size={11}/> : idx + 1}</i>
            <span>{step.badge}</span>
          </button>
        ))}
      </nav>

      <div className="wizard-stage">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={current.id} className="wizard-card stack"
            initial={reduced ? false : { opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? undefined : { opacity: 0, x: -16 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}>
            <div className="wizard-hero">
              <span className="wizard-hero-icon"><Icon size={20}/></span>
              <div>
                <h3>{current.title}</h3>
                <p className="muted">{current.subtitle}</p>
              </div>
            </div>

            {'highlights' in current && <div className="wizard-feature-grid">
              {current.highlights.map(item => {
                const HIcon = item.icon;
                return <div className="wizard-feature-box" key={item.title}>
                  <div className="wizard-feature-head"><HIcon size={15}/><strong>{item.title}</strong></div>
                  <p>{item.desc}</p>
                </div>;
              })}
            </div>}

            {'bullets' in current && <ul className="wizard-bullets">
              {current.bullets.map(text => <li key={text}>{text}</li>)}
            </ul>}

            {'tree' in current && <div className="wizard-tree-box">
              <div className="wizard-tree-head"><Boxes size={14}/><strong>推荐本地工程目录结构</strong><small>只识别 EPXX/资产</small></div>
              <pre className="terminal-log" style={{ margin: 0 }}>{current.tree}</pre>
            </div>}

            <div className="wizard-quick-links">
              {current.id === 'connect' && <>
                <button type="button" onClick={onSettings}><Settings2 size={13}/>前往环境与 CLI 设置</button>
                <button type="button" className="primary" onClick={onMcp}><Cable size={13}/>前往一键配置 MCP</button>
              </>}
              {current.id === 'project' && <>
                <button type="button" className="primary" onClick={onBind}><FolderOpen size={13}/>立即绑定本地工程</button>
              </>}
              {current.id === 'generate' && <>
                <button type="button" className="primary" onClick={onHistory}><History size={13}/>打开 MCP 历史画布匹配分集</button>
              </>}
              {current.id === 'review' && <>
                <button type="button" onClick={onSettings}><BookOpen size={13}/>外观主题与字体设置</button>
                <button type="button" className="primary" onClick={onBind}><Clapperboard size={13}/>绑定工程开始制作</button>
              </>}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="wizard-footer">
        <button type="button" className="text-button" onClick={onClose}>稍后从右上角「?」随时查看</button>
        <div className="actions">
          {!isFirst && <button type="button" onClick={() => setStepIndex(i => Math.max(0, i - 1))}><ArrowLeft size={14}/>上一步</button>}
          {!isLast
            ? <button type="button" className="primary" onClick={() => setStepIndex(i => Math.min(wizardSteps.length - 1, i + 1))}>下一步<ArrowRight size={14}/></button>
            : <button type="button" className="primary" onClick={onClose}><Check size={14}/>完成引导，开始使用</button>}
        </div>
      </div>
    </div>
  </Modal>;
}
