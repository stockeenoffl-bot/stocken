import { useEffect } from 'react'
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { MarketProvider } from '@/contexts/MarketContext'
import { AnalysisProvider } from '@/contexts/AnalysisContext'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { AdminRoute, AdminOnlyRoute, ClientRoute, PublicRoute } from '@/components/layout/RouteGuards'

import DashboardLayout from '@/components/layout/DashboardLayout'
import Landing from '@/pages/Landing'
import Login from '@/pages/Login'
import Register from '@/pages/Register'
import ForgotPassword from '@/pages/ForgotPassword'
import ResetPassword from '@/pages/ResetPassword'
import Terms from '@/pages/Terms'
import Privacy from '@/pages/Privacy'
import SebiDisclaimer from '@/pages/SebiDisclaimer'
import RefundPolicy from '@/pages/RefundPolicy'
import CancellationPolicy from '@/pages/CancellationPolicy'
import AboutUs from '@/pages/AboutUs'
import ContactUs from '@/pages/ContactUs'
import LiveChartPage from '@/pages/LiveChartPage'
import Dashboard from '@/pages/Dashboard'
import Create from '@/pages/Create'
import Preview from '@/pages/Preview'
import OI from '@/pages/OI'
import Users from '@/pages/Users'
import Subscriptions from '@/pages/Subscriptions'
import Notifications from '@/pages/Notifications'
import Learning from '@/pages/Learning'
import Security from '@/pages/Security'
import Broker from '@/pages/Broker'
import Home from '@/pages/Home'
import IndianMarkets from '@/pages/IndianMarkets'

function RecoveryWatcher() {
  const { isRecovery } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (isRecovery && location.pathname !== '/reset-password') {
      navigate('/reset-password', { replace: true })
    }
  }, [isRecovery, location.pathname, navigate])

  return null
}

export default function App() {
  return (
    <AuthProvider>
      <RecoveryWatcher />
      <Toaster position="top-right" theme="dark" richColors closeButton />
      <MarketProvider>
        <AnalysisProvider>
          <Routes>
            {/* Top-Level Public Routes - Accessible to anyone with or without sign in */}
            <Route path="/" element={<Landing />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/sebi-disclaimer" element={<SebiDisclaimer />} />
            <Route path="/refund-policy" element={<RefundPolicy />} />
            <Route path="/cancellation-policy" element={<CancellationPolicy />} />
            <Route path="/about" element={<AboutUs />} />
            <Route path="/contact" element={<ContactUs />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* Guest-Only Auth Routes */}
            <Route element={<PublicRoute />}>
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
            </Route>

            {/* Admin & Editor Shared Routes (Charts, Zones, Analysis, User Management) */}
            <Route element={<AdminRoute />}>
              <Route element={<DashboardLayout />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/indian-markets" element={<IndianMarkets />} />
                <Route path="/chart" element={<LiveChartPage />} />
                <Route path="/create" element={<Create />} />
                <Route path="/preview" element={<Preview />} />
                <Route path="/oi" element={<OI />} />
                <Route path="/users" element={<Users />} />
                <Route path="/learning" element={<Learning />} />

                {/* Strictly Admin-Only Routes (Editors cannot view subscriptions/payments or system credentials) */}
                <Route element={<AdminOnlyRoute />}>
                  <Route path="/subscriptions" element={<Subscriptions />} />
                  <Route path="/notifications" element={<Notifications />} />
                  <Route path="/security" element={<Security />} />
                  <Route path="/broker" element={<Broker />} />
                </Route>
              </Route>
            </Route>

            {/* Client Subscriber Routes (Charts, OI Data, Indian Markets, Learning, My Subscription) */}
            <Route element={<ClientRoute />}>
              <Route path="/app" element={<DashboardLayout isClient={true} />}>
                <Route index element={<Home />} />
                <Route path="indian-markets" element={<IndianMarkets />} />
                <Route path="chart" element={<LiveChartPage />} />
                <Route path="oi" element={<OI />} />
                <Route path="learning" element={<Learning />} />
                <Route path="subscription" element={<Subscriptions isClient={true} />} />
              </Route>
            </Route>
          </Routes>
        </AnalysisProvider>
      </MarketProvider>
    </AuthProvider>
  )
}
