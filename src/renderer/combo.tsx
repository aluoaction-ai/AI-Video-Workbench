import { Children, isValidElement, type ReactNode } from 'react';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

const token = (value: string | number) => 'v:' + value;
type ChoiceProps = { value: string | number; children?: ReactNode; disabled?: boolean };

export function Choice({ value, children, disabled }: ChoiceProps) {
  return <Select.Item className="combo-option" value={token(value)} disabled={disabled}>
    <Select.ItemText>{children}</Select.ItemText><Select.ItemIndicator><Check size={13}/></Select.ItemIndicator>
  </Select.Item>;
}
export function Combo({ value, onValueChange, children, disabled, className, triggerText, onOpenChange, 'aria-label': label }: {
  value: string | number; children?: ReactNode; onValueChange(value: string): void; disabled?: boolean;
  className?: string; triggerText?: string; onOpenChange?(open:boolean):void; 'aria-label'?: string;
}) {
  const items = Children.toArray(children);
  const selected = items.find(item => isValidElement<ChoiceProps>(item) && token(item.props.value) === token(value));
  return <Select.Root onOpenChange={onOpenChange} value={selected ? token(value) : ''} disabled={disabled || !items.length} onValueChange={key => onValueChange(key.slice(2))}>
    <Select.Trigger className={'combo-trigger ' + (className ?? '')} aria-label={label} title={triggerText} data-value={value}>
      <span className="combo-current">{triggerText ?? <Select.Value placeholder="请选择"/>}</span>
      <Select.Icon asChild><ChevronDown size={12}/></Select.Icon>
    </Select.Trigger>
    <Select.Portal container={document.querySelector<HTMLElement>('#studio-portals') ?? undefined}>
      <Select.Content className="combo-menu" data-combo-menu position="popper" sideOffset={5} collisionPadding={9}>
        <Select.Viewport className="combo-viewport">{items}</Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
