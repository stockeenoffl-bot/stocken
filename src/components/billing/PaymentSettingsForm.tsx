import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { errMsg } from '@/services/subscriptionService'
import { buildUpiLink, paymentService } from '@/services/paymentService'

const inputCls =
  'w-full px-3 py-2 rounded-lg border text-sm outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]'

/** Admin: the UPI ID and name customers see on the payment page. */
export default function PaymentSettingsForm() {
  const [upiId, setUpiId] = useState('')
  const [payeeName, setPayeeName] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    paymentService
      .getSettings()
      .then((s) => {
        setUpiId(s.upi_id)
        setPayeeName(s.payee_name)
        setLoaded(true)
      })
      .catch((err) => toast.error('Could not load payment details: ' + errMsg(err)))
  }, [])

  const cleanUpi = upiId.trim()
  const valid = /^[\w.-]{2,}@[a-zA-Z][\w.-]*$/.test(cleanUpi)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) {
      toast.error('Enter a valid UPI ID, for example name@okicici')
      return
    }
    setSaving(true)
    try {
      await paymentService.saveSettings({ upi_id: cleanUpi, payee_name: payeeName.trim() })
      toast.success('Payment details saved. Customers see them now.')
    } catch (err) {
      toast.error(errMsg(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="pb-4 border-b border-[var(--border-subtle)]">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Payment Details</h3>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">
          Customers pay to this UPI ID. Scan the QR code with your phone to check it before saving.
        </p>
      </div>
      <form onSubmit={handleSave} className="flex flex-col sm:flex-row gap-6">
        <div className="flex-1 space-y-3 max-w-sm">
          <div>
            <label htmlFor="set-upi" className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
              UPI ID
            </label>
            <input
              id="set-upi"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              autoComplete="off"
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label htmlFor="set-payee" className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
              Name shown in the customer's UPI app
            </label>
            <input id="set-payee" value={payeeName} onChange={(e) => setPayeeName(e.target.value)} className={inputCls} />
          </div>
          <button
            type="submit"
            disabled={saving || !loaded}
            className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 disabled:opacity-60"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            Save
          </button>
        </div>
        {valid && (
          <div className="p-3 bg-white rounded-lg self-start">
            <QRCodeSVG
              value={buildUpiLink({ upi_id: cleanUpi, payee_name: payeeName }, 1, 'Zonal Edge test')}
              size={140}
              title="Test QR code for Rs 1"
            />
            <p className="text-[10px] text-center text-slate-700 mt-1">Test QR (₹1)</p>
          </div>
        )}
      </form>
    </div>
  )
}
