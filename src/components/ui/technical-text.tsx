import { AppText, type AppTextProps } from './app-text';

export interface TechnicalTextProps extends Omit<AppTextProps, 'variant'> {
  variant?: 'metric' | 'technical' | 'console';
}

export function TechnicalText({ variant = 'technical', ...props }: TechnicalTextProps) {
  return <AppText {...props} variant={variant} />;
}
