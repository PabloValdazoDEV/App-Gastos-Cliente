import {
  CalendarDays,
  ChartNoAxesCombined,
  CircleEllipsis,
  House,
  ReceiptText,
} from 'lucide-react';

export const primaryNavigation = Object.freeze([
  {
    label: 'Inicio',
    to: '/dashboard',
    icon: House,
    end: true,
  },
  {
    label: 'Gastos',
    to: '/gastos',
    icon: ReceiptText,
    relatedPaths: ['/suministros', '/facturas'],
  },
  { label: 'Calendario', to: '/calendario', icon: CalendarDays },
  {
    label: 'Mes',
    to: '/planificacion',
    icon: ChartNoAxesCombined,
    relatedPaths: ['/simulador', '/presupuesto'],
  },
  {
    label: 'Más',
    to: '/mas',
    icon: CircleEllipsis,
    relatedPaths: ['/ajustes', '/hogar', '/notificaciones', '/cuentas', '/compras'],
  },
]);
