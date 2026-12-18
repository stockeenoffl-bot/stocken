import { useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'

export default function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false)
  return (
    <span className="relative block">
      <input {...props} type={show ? 'text' : 'password'} className="ze-in !pr-12" />
      <button
        type="button"
        onClick={() => setShow(!show)}
        aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-0 top-0 grid h-full w-12 place-items-center text-[#A9A4C4] hover:text-white"
      >
        {show ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
  )
}
