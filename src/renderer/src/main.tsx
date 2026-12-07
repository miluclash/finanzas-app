import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashRouter, RouterProvider } from 'react-router-dom'
import { App } from './App'
import { aplicarTemaInicial } from './core/shell/theme'
import './styles.css'

// Oscuro por defecto: el tema se pone antes del primer pintado y luego lo ajusta `settings.theme`
aplicarTemaInicial()

// Router de datos (necesario para `useBlocker`, que pide confirmar antes de salir de un panel con cambios sin guardar).
// Una sola ruta comodín: las rutas de la app viven en `App` (`<Routes>`).
const router = createHashRouter([{ path: '*', element: <App /> }])

const qc = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: false, staleTime: 5_000 },
    mutations: { retry: false }
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>
)
