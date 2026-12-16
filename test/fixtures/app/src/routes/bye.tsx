import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/bye')({ component: () => <p id="bye">bye</p> })
