import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, BookOpen, Boxes, Cable, Check, CircleHelp, Clapperboard, Film, FolderOpen, History, Layers3, Settings2, Sparkles } from 'lucide-react';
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
    id: 'welcome', badge:'开始使用', icon: Sparkles,
    title:'你想先做什么？',
    subtitle:'可以先看本地视频，之后再连接 AI 和在线画布。点击上方步骤可随时跳转。',
    highlights:[
      {icon:FolderOpen,title:'只看本地片段',desc:'绑定工程，选择集数，打开右侧「本地」。无需安装 CLI 或登录网站。'},
      {icon:Film,title:'查看网站成片',desc:'接入画布 MCP 并完成网页授权，关联对应分集，即可看片和下载。'},
      {icon:Layers3,title:'从剧本做分镜',desc:'导入剧本，选择角色、场景和音色，让智能体辅助出词。提交生成需要本人确认。'},
    ],
  },
  {
    id:'connect',badge:'连接服务',icon:Cable,title:'根据需要接入服务',
    subtitle:'只使用网页画布时可以跳过 CLI。网络设置不会修改系统代理。',
    bullets:[
      '网站片段 · 在「MCP 服务器」粘贴平台接入指令或 https://www.dramaly.com/canvas-agent/mcp，核对后点击浏览器授权，在官网同意。',
      '智能体 · 在「环境与网络」检查 Codex 或 Antigravity，再到「引擎与连接」登录其中一个。也可以直接配置兼容 API。',
      '连接失败 · 检查代理端口。国内画布可单独设置直连，重新测试授权。模型调用可能产生费用。',
    ],
  },
  {
    id:'project',badge:'绑定工程',icon:FolderOpen,title:'选择包含各集文件夹的上级目录',
    subtitle:'例如选择「我的短剧」，再从顶栏切换 EP01。目录不一致时可以调整映射。',
    bullets:[
      '在「本集剧本」上传整剧或补充单集。素材缩略图右下角的放大镜可以查看原图。',
      '在「视频预览 → 本地」点击文件夹，指定本集视频位置。选用学习规则后，下一集会沿用相同目录结构。',
    ],
    tree:`我的短剧/
├── EP01/
│   ├── 资产/   角色、场景、道具、站位图、音色、视频
│   └── 素材/   已下载的视频
└── EP02/
    └── 素材/`,
  },
  {
    id:'generate',badge:'分镜与画布',icon:Clapperboard,title:'先核对集数，再确认生成',
    subtitle:'只想审片时，关联分集后可直接跳到下一步。',
    bullets:[
      '在「MCP 历史画布」选择网站项目，匹配本地分集。核对画布标题与操作权限。',
      '从剧本拆段或手动添加镜头，勾选素材，使用「智能体出词」并将提示词填入目标镜头。可在任务队列查看进度和停止任务。',
      '在 Chrome 或 Edge 打开本集 Dramaly 画布，选中视频节点后点「网页报价」。工作台只读同步项目余额、当前节点的线路和报价。MCP 默认线路可能不同，指定国内或海外时请在网页核对。',
      '只想准备素材和参数，请点「建框连线」。准备好后由你点击生成，可能消耗平台额度。默认再次确认，可在「设置中心 → 默认任务分工」调整。',
    ],
  },
  {
    id:'review',badge:'审片与更新',icon:Film,title:'打开片段，切换到居中或全屏',
    subtitle:'弹窗可收回右栏，按 Esc 退出全屏。播放不需要调用出词模型。',
    bullets:[
      '在「网站片段」或「本地」选择视频，点击画面右上角的「弹窗」或「全屏」。网站链接失效时点刷新，重新读取本集片段。',
      '用「多选下载」保存到指定目录。隐藏只影响本地列表，删除远端节点会改变网站画布。',
      '「设置中心 → 软件更新」显示当前版本。绿色表示已是最新，红色表示有新版。官方正式版默认自动下载，由你决定何时重启安装。',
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

  return <Modal title="AI 视频工作台 · 快速入门" onClose={onClose} wide>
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
              <div className="wizard-tree-head"><Boxes size={14}/><strong>推荐本地工程目录结构</strong><small>示例，可调整</small></div>
              <pre className="terminal-log" style={{ margin: 0 }}>{current.tree}</pre>
            </div>}

            <div className="wizard-quick-links">
              {current.id === 'welcome' && <>
                <button type="button" className="primary" onClick={onBind}><FolderOpen size={14}/>绑定工程</button>
                <button type="button" onClick={onMcp}><Cable size={14}/>连接网站</button>
              </>}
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
                <button type="button" onClick={onSettings}><BookOpen size={13}/>环境与网络设置</button>
                <button type="button" className="primary" onClick={onBind}><Clapperboard size={13}/>绑定工程开始制作</button>
              </>}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="wizard-footer">
        <button type="button" className="text-button" onClick={onClose}>跳过引导</button>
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
