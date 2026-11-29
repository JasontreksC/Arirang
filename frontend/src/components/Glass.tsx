import type { HTMLAttributes, ReactNode } from 'react';

type Props = HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'section';
  children?: ReactNode;
};

export default function Glass({ as: Tag = 'div', className, children, ...props }: Props) {
  return (
    <Tag className={className ? `glass ${className}` : 'glass'} {...props}>
      {children}
    </Tag>
  );
}
