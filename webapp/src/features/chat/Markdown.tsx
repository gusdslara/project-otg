import { isValidElement, memo, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { safeUrl } from '@/lib/utils'
import { CodeBlock } from './CodeBlock'

const plain = (node: ReactNode): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(plain).join('') : isValidElement<{ children?: ReactNode }>(node) ? plain(node.props.children) : ''

// HTML vindo do agente aparece como texto (react-markdown não interpreta HTML) e imagens viram links: nada externo carrega sozinho.
const components: Components = {
  a: ({ href, children }) => { const url = safeUrl(href); return url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <span>{children}</span> },
  img: ({ src, alt }) => { const url = safeUrl(src); return url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow">{alt || url}</a> : <span>{alt}</span> },
  pre: ({ children }) => {
    const code = (Array.isArray(children) ? children[0] : children) as ReactElement<{ className?: string; children?: ReactNode }>
    return <CodeBlock code={plain(code).replace(/\n$/, '')} language={/language-([\w+#.-]+)/.exec(code?.props?.className ?? '')?.[1] ?? ''} />
  },
  table: ({ children }) => <div className="overflow-x-auto" tabIndex={0}><table>{children}</table></div>,
}
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="rich"><ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={url => safeUrl(url) ?? ''}>{text}</ReactMarkdown></div>
})
