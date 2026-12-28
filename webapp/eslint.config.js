import js from '@eslint/js'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': hooks },
    rules: { ...hooks.configs.recommended.rules },
  },
  { files: ['public/sw.js'], languageOptions: { globals: globals.serviceworker } },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-restricted-syntax': ['error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Nunca renderize HTML vindo de agentes.' },
        { selector: "AssignmentExpression[left.property.name='innerHTML']", message: 'Nunca renderize HTML vindo de agentes.' },
        // A recusa do servidor chega em português: errorText() a mostra no idioma da tela.
        { selector: 'JSXExpressionContainer MemberExpression[property.name="message"]:matches([object.name=/^(error|failure)$/], [object.property.name="error"])', message: 'Mostre a falha com errorText(error), que a traduz.' }],
    },
  },
)
