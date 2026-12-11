import React from 'react';
import { formatNumber } from '../unitStatistics';

export interface FocusBarItem {
  key: string;
  label: string;
  value: number;
  caption?: string;
}

interface FocusBarListProps {
  items: FocusBarItem[];
  emptyLabel: string;
  /** Classe extra na lista (ex.: `academy-bars`, o visual da aba Academia). */
  className?: string;
}

// Lista de barras horizontais (dias, horarios, meses) dos numeros da unidade: Central do
// superadmin (desktop e mobile) e aba Academia do Head Coach.
const FocusBarList: React.FC<FocusBarListProps> = ({ items, emptyLabel, className }) => {
  if (items.length === 0) {
    return <div className="app-empty">{emptyLabel}</div>;
  }

  const max = items.reduce((largest, item) => Math.max(largest, item.value), 0);

  return (
    <div className={className ? `superadmin-bar-list ${className}` : 'superadmin-bar-list'}>
      {items.map((item) => (
        <div key={item.key} className="superadmin-bar-item">
          <div className="superadmin-bar-item__header">
            <span>{item.label}</span>
            <strong>{formatNumber(item.value)}</strong>
          </div>
          <div className="superadmin-bar superadmin-bar--thin">
            <span style={{ width: `${max > 0 ? Math.max(6, Math.round((item.value / max) * 100)) : 0}%` }} />
          </div>
          {item.caption ? <p className="superadmin-bar-item__footer">{item.caption}</p> : null}
        </div>
      ))}
    </div>
  );
};

export default FocusBarList;
