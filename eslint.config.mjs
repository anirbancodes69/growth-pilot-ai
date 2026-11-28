// Root ESLint flat config. The rules live in the shared preset
// (@growthpilot/config/eslint) so every workspace lints identically.
import { createEslintConfig } from '@growthpilot/config/eslint';

export default createEslintConfig({ tsconfigRootDir: import.meta.dirname });
