import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function PageHeader({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  return (
    <header className="page-header">
      <button type="button" className="btn btn-plain" onClick={onBack}><Icon name="back" size={20} />Menu</button>
      <h1 className="flex-1 text-[22px]">{title}</h1>
      {children}
    </header>
  );
}
