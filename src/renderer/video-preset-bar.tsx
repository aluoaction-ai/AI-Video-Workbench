import * as Popover from '@radix-ui/react-popover';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Maximize2, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { McpVideoModel, Project, VideoGenOptions, VideoInputMode } from '../shared';
import { Choice, Combo } from './combo';
import { invoke } from './client';

const defaultModels: McpVideoModel[] = [
  {
    modelCode: 'seedance-2.5', name: 'Seedance 2.5',
    aspectRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    resolutions: ['480p', '720p', '1080p'],
    durations: ['-1', ...Array.from({ length: 27 }, (_, i) => String(i + 4))],
    durationRange: '4-30', defaultAspectRatio: 'adaptive', defaultResolution: '720p', defaultDuration: '5', supportsAudio: true,
  },
  {
    modelCode: 'seedance-2.5-flash', name: 'Seedance 2.5 Flash',
    aspectRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    resolutions: ['480p', '720p'],
    durations: ['-1', ...Array.from({ length: 27 }, (_, i) => String(i + 4))],
    durationRange: '4-30', defaultAspectRatio: 'adaptive', defaultResolution: '720p', defaultDuration: '5', supportsAudio: true,
  },
  {
    modelCode: 'happywan', name: 'HappyWan',
    aspectRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    resolutions: ['480p', '720p', '1080p'],
    durations: ['-1', ...Array.from({ length: 44 }, (_, i) => String(i + 2))],
    durationRange: '2-45', defaultAspectRatio: '16:9', defaultResolution: '720p', defaultDuration: '10', supportsAudio: true,
  },
  {
    modelCode: 'happywan-prime', name: 'HappyWan Prime',
    aspectRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    resolutions: ['480p', '720p', '1080p'],
    durations: ['-1', ...Array.from({ length: 44 }, (_, i) => String(i + 2))],
    durationRange: '2-45', defaultAspectRatio: '16:9', defaultResolution: '720p', defaultDuration: '10', supportsAudio: true,
  },
  {
    modelCode: 'wan3.0', name: 'Wan 3.0',
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    resolutions: ['480p', '720p', '1080p'],
    durations: ['5', '10', '15'],
    durationRange: '5-15', defaultAspectRatio: '16:9', defaultResolution: '720p', defaultDuration: '5', supportsAudio: true,
  },
  {
    modelCode: 'kling-4.0', name: 'Kling 4.0',
    aspectRatios: ['16:9', '9:16', '1:1'],
    resolutions: ['720p', '1080p'],
    durations: ['5', '10'],
    durationRange: '5-10', defaultAspectRatio: '16:9', defaultResolution: '720p', defaultDuration: '5', supportsAudio: false,
  },
];

const modeLabels: { id: VideoInputMode; label: string }[] = [
  { id: 'multimodal', label: '全能参考' },
  { id: 'reference', label: '参考图' },
  { id: 'first_frame', label: '首帧' },
  { id: 'first_last', label: '首尾帧' },
  { id: 'text', label: '文生视频' },
];

const ratioIconSize: Record<string, [number, number]> = {
  '21:9': [18, 8],
  '16:9': [16, 10],
  '4:3': [14, 11],
  '1:1': [12, 12],
  '3:4': [11, 14],
  '9:16': [10, 16],
};

export function loadSavedVideoPrefs(project?: Project): VideoGenOptions {
  if (project?.videoPrefs && Object.keys(project.videoPrefs).length) return project.videoPrefs;
  for (const key of [project ? 'videoPrefs:' + project.id : '', 'videoPrefs:global'].filter(Boolean)) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as VideoGenOptions;
    } catch { /* ignore */ }
  }
  return {
    model: 'seedance-2.5',
    inputMode: 'multimodal',
    aspectRatio: '16:9',
    resolution: '720p',
    duration: '10',
    generateAudio: true,
    submit: true,
  };
}

const modelCache = new Map<string, McpVideoModel[]>();

export function VideoPresetBar({ project, episode, serverId, onProject, onChange }: {
  project?: Project;
  episode: string;
  serverId: string;
  onProject?: (project: Project) => void;
  onChange?: (prefs: VideoGenOptions) => void;
}) {
  const [prefs, setPrefs] = useState<VideoGenOptions>(() => loadSavedVideoPrefs(project));
  const [models, setModels] = useState<McpVideoModel[]>(() => modelCache.get(serverId + ':' + (prefs.inputMode ?? 'multimodal')) ?? defaultModels);
  const saveTimer = useRef<number>(0);

  // Sync when project.videoPrefs changes externally (e.g. from CanvasDialog or switching project)
  const prefSignature = JSON.stringify(project?.videoPrefs ?? {});
  useEffect(() => {
    setPrefs(loadSavedVideoPrefs(project));
  }, [project?.id, prefSignature]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  // Load real model contracts from DramaTV MCP when linked (cached per server+mode, 0 CLI quota)
  const linkedCanvas = project?.canvasLinks?.[episode];
  const mode = prefs.inputMode ?? 'multimodal';
  useEffect(() => {
    if (!project || !episode || !serverId || !linkedCanvas || linkedCanvas.serverId !== serverId) return;
    const cacheKey = serverId + ':' + mode;
    const cached = modelCache.get(cacheKey);
    if (cached?.length) { setModels(cached); return; }
    let active = true;
    void invoke<{ linked: boolean; models: McpVideoModel[] }>('dramatv:models', serverId, project.id, episode, mode)
      .then(res => {
        if (!active || !res.models.length) return;
        modelCache.set(cacheKey, res.models);
        setModels(res.models);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [project?.id, episode, serverId, linkedCanvas?.canvasId, mode]);

  function commit(patch: Partial<VideoGenOptions>) {
    const next: VideoGenOptions = { ...prefs, ...patch, submit: true };
    setPrefs(next);
    onChange?.(next);
    try {
      if (project) localStorage.setItem('videoPrefs:' + project.id, JSON.stringify(next));
      localStorage.setItem('videoPrefs:global', JSON.stringify(next));
    } catch { /* ignore */ }
    if (project && onProject) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void invoke<Project>('projects:saveVideoPrefs', project.id, next).then(onProject).catch(() => {});
      }, 300);
    }
  }

  const currentModel = useMemo(
    () => models.find(m => m.modelCode === prefs.model) ?? models[0] ?? defaultModels[0],
    [models, prefs.model],
  );

  const aspectList = currentModel.aspectRatios.length ? currentModel.aspectRatios : ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
  const resList = currentModel.resolutions.length ? currentModel.resolutions : ['480p', '720p', '1080p'];
  const rangeFallbackDurations = useMemo(() => {
    const m = currentModel.durationRange?.trim().match(/^(\d+)\s*[-~–]\s*(\d+)$/);
    if (!m) return ['-1', ...Array.from({ length: 27 }, (_, i) => String(i + 4))];
    const min = Math.max(1, Number(m[1]));
    const max = Math.min(120, Number(m[2]));
    const auto = /seedance|wan|happywan/i.test(currentModel.modelCode + ' ' + currentModel.name);
    const list = auto ? ['-1'] : [];
    for (let s = min; s <= max; s++) list.push(String(s));
    return list;
  }, [currentModel.durationRange, currentModel.modelCode, currentModel.name]);
  const durList = currentModel.durations.length ? currentModel.durations : rangeFallbackDurations;
  const supportsAutoDur = durList.includes('-1');
  const numericDurations = durList.map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const minDur = numericDurations[0] ?? 4;
  const maxDur = numericDurations.at(-1) ?? 30;

  const activeAspect = prefs.aspectRatio && aspectList.includes(prefs.aspectRatio) ? prefs.aspectRatio : (currentModel.defaultAspectRatio ?? aspectList[0]);
  const activeRes = prefs.resolution && resList.includes(prefs.resolution) ? prefs.resolution : (currentModel.defaultResolution ?? resList[0]);
  const activeDur = prefs.duration && durList.includes(prefs.duration) ? prefs.duration : (currentModel.defaultDuration ?? String(minDur));
  const isAutoDur = activeDur === '-1';
  const sliderVal = isAutoDur ? (numericDurations.includes(10) ? 10 : minDur) : Math.max(minDur, Math.min(maxDur, Number(activeDur) || minDur));
  const audioOn = prefs.generateAudio !== false;

  const aspectSummary = activeAspect === 'adaptive' ? 'Auto' : activeAspect;
  const durSummary = isAutoDur ? '自适应' : activeDur + 's';
  const hasAutoAspect = aspectList.includes('adaptive');
  const fixedAspects = aspectList.filter(r => r !== 'adaptive');

  function pickModel(code: string) {
    const nextModel = models.find(m => m.modelCode === code);
    if (!nextModel) { commit({ model: code }); return; }
    commit({
      model: code,
      aspectRatio: prefs.aspectRatio && nextModel.aspectRatios.includes(prefs.aspectRatio) ? prefs.aspectRatio : (nextModel.defaultAspectRatio ?? nextModel.aspectRatios[0]),
      resolution: prefs.resolution && nextModel.resolutions.includes(prefs.resolution) ? prefs.resolution : (nextModel.defaultResolution ?? nextModel.resolutions[0]),
      duration: prefs.duration && nextModel.durations.includes(prefs.duration) ? prefs.duration : (nextModel.defaultDuration ?? nextModel.durations[0]),
    });
  }

  return <div className="preset-bar">
    <Combo className="preset-model-combo" aria-label="生视频模型" value={currentModel.modelCode} onValueChange={pickModel} triggerText={currentModel.name}>
      {models.map(m => <Choice key={m.modelCode} value={m.modelCode}>{m.name}{m.durationRange ? ' (' + m.durationRange + 's)' : ''}</Choice>)}
    </Combo>
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="preset-trigger" title="调整比例、画质、时长与音频预设（自动永久记住，下次直接复用）">
          <SlidersHorizontal size={13}/>
          <span>{aspectSummary} · {activeRes} · {durSummary}</span>
          {currentModel.supportsAudio !== false && (audioOn ? <Volume2 size={13}/> : <VolumeX size={13}/>)}
          <ChevronDown size={12}/>
        </button>
      </Popover.Trigger>
      <Popover.Portal container={document.getElementById('studio-portals') ?? undefined}>
        <Popover.Content className="preset-popover" side="bottom" align="start" sideOffset={6} collisionPadding={10} avoidCollisions>
          <div className="preset-section preset-modes-row">
            <div className="preset-label"><span>输入模式</span><small>{modeLabels.find(m => m.id === mode)?.label}</small></div>
            <div className="preset-modes">
              {modeLabels.map(item => <button type="button" key={item.id} aria-pressed={mode === item.id}
                onClick={() => commit({ inputMode: item.id })}>{item.label}</button>)}
            </div>
          </div>

          <div className="preset-columns">
            <div className="preset-col">
              <div className="preset-section">
                <div className="preset-label"><span>比例</span><small>{aspectSummary}</small></div>
                <div className="preset-ratio-layout">
                  {hasAutoAspect && <button type="button" className="preset-ratio-auto" aria-pressed={activeAspect === 'adaptive'}
                    onClick={() => commit({ aspectRatio: 'adaptive' })}>
                    <Maximize2 size={13}/><span>Auto</span>
                  </button>}
                  <div className="preset-ratio-grid">
                    {fixedAspects.map(ratio => {
                      const [w, h] = ratioIconSize[ratio] ?? [14, 10];
                      return <button type="button" className="preset-ratio-tile" key={ratio} aria-pressed={activeAspect === ratio}
                        onClick={() => commit({ aspectRatio: ratio })}>
                        <i className="ratio-box" style={{ width: w, height: h }}/>
                        <span>{ratio}</span>
                      </button>;
                    })}
                  </div>
                </div>
              </div>

              {currentModel.supportsAudio !== false && <div className="preset-section">
                <div className="preset-label"><span>生成音频</span><small>{audioOn ? '开启' : '关闭'}</small></div>
                <div className="preset-segmented">
                  <button type="button" aria-pressed={audioOn} onClick={() => commit({ generateAudio: true })}>开启</button>
                  <button type="button" aria-pressed={!audioOn} onClick={() => commit({ generateAudio: false })}>关闭</button>
                </div>
              </div>}
            </div>

            <div className="preset-col">
              <div className="preset-section">
                <div className="preset-label"><span>画质</span><small>{activeRes}</small></div>
                <div className="preset-segmented">
                  {resList.map(res => <button type="button" key={res} aria-pressed={activeRes === res}
                    onClick={() => commit({ resolution: res })}>{res}</button>)}
                </div>
              </div>

              <div className="preset-section">
                <div className="preset-label">
                  <span>时长</span>
                  <div className="preset-dur-head">
                    {supportsAutoDur && <button type="button" className="preset-auto-chip" aria-pressed={isAutoDur}
                      onClick={() => commit({ duration: isAutoDur ? String(sliderVal) : '-1' })}>
                      自适应
                    </button>}
                    <strong>{durSummary}</strong>
                  </div>
                </div>
                {numericDurations.length > 1 && <div className="preset-slider-row">
                  <input type="range" min={minDur} max={maxDur} step={1} value={sliderVal}
                    onChange={e => {
                      const raw = Number(e.target.value);
                      const nearest = numericDurations.reduce((best, cur) => Math.abs(cur - raw) < Math.abs(best - raw) ? cur : best, numericDurations[0]);
                      commit({ duration: String(nearest) });
                    }}/>
                  <div className="preset-slider-scale"><small>{minDur}s</small><small>{maxDur}s</small></div>
                </div>}
              </div>

              <div className="preset-foot">✓ 已自动记住 · 每次生成新开窗口</div>
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}
