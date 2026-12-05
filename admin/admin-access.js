window.RGAdminAccess = {
  defaultProfile: {
    key: 'full_admin',
    label: 'Administrador',
    allowedViews: ['overview', 'vehicles', 'leads', 'insurance', 'financing', 'metrics', 'settings'],
    landingView: 'overview',
    canChangePassword: true,
    restricted: false,
  },
  users: {
    'taller@rgcars.com.ar': {
      key: 'inspections_only',
      label: 'Peritajes',
      allowedViews: ['vehicles'],
      landingView: 'vehicles',
      canChangePassword: false,
      restricted: true,
      note: 'Elegí un vehículo para cargar su ficha de peritaje.',
    },
    'ventas@rgcars.com.ar': {
      key: 'ventas',
      label: 'Ventas',
      allowedViews: ['vehicles', 'leads'],
      landingView: 'vehicles',
      canChangePassword: false,
      restricted: true,
      note: 'Acceso restringido a Vehículos y Leads.',
    },
  },
};
