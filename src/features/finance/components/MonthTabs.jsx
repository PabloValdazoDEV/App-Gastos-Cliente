import { NavLink } from 'react-router-dom';

// "Mes" groups everything about the month's money: preparing it, the
// breakdown of the estimate and the "what if" simulator.
const tabs = [
  { to: '/planificacion', label: 'Preparar' },
  { to: '/presupuesto', label: 'Desglose' },
  { to: '/simulador', label: '¿Y si…?' },
];

export function MonthTabs() {
  return (
    <nav aria-label="Secciones del mes" className="flex gap-1 overflow-x-auto rounded-xl bg-surface-muted p-1">
      {tabs.map((tab) => (
        <NavLink
          className={({ isActive }) => `inline-flex min-h-11 flex-1 shrink-0 items-center justify-center rounded-lg px-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${isActive ? 'bg-brand text-on-brand' : 'text-text hover:bg-surface'}`}
          key={tab.to}
          to={tab.to}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
