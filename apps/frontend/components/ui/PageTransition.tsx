'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { usePathname } from 'next/navigation'

export default function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()

  return (
    // BASE-NOJS-01：initial={false} 讓首屏（SSR／hydration）直接以最終狀態渲染（opacity 1）——
    // 無 JS、JS 失敗或 hydration 失敗時內容仍可讀；之後換頁（key 改變）仍照原本的淡入淡出轉場。
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={pathname}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.4, ease: 'easeInOut' }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}
