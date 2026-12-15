import { Fragment, type ReactNode } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';

export function StudioPanels({ left, board, controls, preview, agent }: {
  left?: ReactNode; board?: ReactNode; controls: ReactNode; preview?: ReactNode; agent?: ReactNode;
}) {
  const active = [
    { id: 'library', size: '25%', min: 225, element: left },
    { id: 'storyboard', size: '38%', min: 300, element: board },
    { id: 'inspector', size: '37%', min: 320, element: <div className="studio-inspector">
      <div className="inspector-toolbar">{controls}</div>
      <div className="inspector-body">{agent && preview ?
        <Group className="inspector-split" id="inspector-split" orientation="vertical">
          <Panel id="preview-split" minSize={155} defaultSize="42%" className="studio-panel">{preview}</Panel>
          <Separator className="studio-separator vertical" aria-label="调整预览与智能体高度"/>
          <Panel id="agent-split" minSize={320} defaultSize="58%" className="studio-panel">{agent}</Panel>
        </Group> : agent ?? preview ?? <div className="chat-empty">从底部 Dock 恢复制作窗口</div>}</div>
    </div> },
  ].filter(panel => panel.element);
  const panelIds = active.map(panel => panel.id);
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: 'workbench-v2.1', panelIds, storage: localStorage, onlySaveAfterUserInteractions: true });
  return <Group orientation="horizontal" className="studio-panels" id="studio-panels" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
    {active.map((panel, index) => <Fragment key={panel.id}>
      {index > 0 && <Separator id={'before-' + panel.id} className="studio-separator" aria-label="调整分栏宽度"/>}
      <Panel id={panel.id} className="studio-panel" minSize={panel.min} defaultSize={active.length === 3 ? panel.size : undefined}>{panel.element}</Panel>
    </Fragment>)}
  </Group>;
}
