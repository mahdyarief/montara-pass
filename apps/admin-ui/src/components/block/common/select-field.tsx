import type { IconArrowDown } from '@tabler/icons-react'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface Option {
  label: string
  value: string
  icon?: typeof IconArrowDown
}

interface SelectFieldProps {
  placeholder: string
  options: Option[]
  onSelect: (value: string) => void
  defaultValue?: string
  value?: string
  className?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  'aria-label'?: string
}

export default function SelectField({
  placeholder,
  options,
  onSelect,
  defaultValue,
  value,
  className,
  size,
  'aria-label': ariaLabel,
}: SelectFieldProps) {
  return (
    <Select
      onValueChange={onSelect}
      defaultValue={defaultValue}
      value={value}
      indicatorPosition="right"
    >
      <SelectTrigger size={size} className={className ?? 'w-50'} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.icon && <option.icon className="mr-2 h-4 w-4" />}
            <span>{option.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
