import { Switch } from '@/components/ui/switch'
import { FC } from 'react'
import { Trash2 } from 'lucide-react'
import styles from './index.module.css'
import { useNavigate, useParams } from 'react-router-dom'
import AILogo from '@/components/Form/modelForm/Icons'
import { useProviderStore } from '@/store/providerStore'
export interface IProviderCardProps {
  id: string
  providerName: string
  Icon: string
  enable: number
  type?: string
}
const ProviderCard: FC<IProviderCardProps> = ({
  providerName,
  Icon,
  id,
  enable,
  type,
}: IProviderCardProps) => {
  const navigate = useNavigate()
  const updateProvider = useProviderStore(state => state.updateProvider)
  const deleteProvider = useProviderStore(state => state.deleteProvider)
  const handleClick = () => {
    navigate(`/settings/model/${id}`)
  }
  const handleEnable = () => {
    console.log('enable', enable)
    updateProvider({
      id,
      enabled: enable == 1 ? 0 : 1,
    })
  }
  const handleDelete = async () => {
    if (!window.confirm(`确定要删除供应商「${providerName}」吗？`)) return
    const deleted = await deleteProvider(id)
    if (deleted && isActive) navigate('/settings/model')
  }
  const rawId = useParams()
  console.log('rawId', rawId)
  // @ts-ignore
  const { id: currentId } = useParams()
  const isActive = currentId === id
  return (
    <div
      onClick={() => {
        handleClick()
      }}
      className={
        styles.card +
        ' flex h-14 items-center justify-between rounded border border-[#f3f3f3] p-2' +
        (isActive ? ' bg-[#F0F0F0] font-semibold text-blue-600' : '')
      }
    >
      <div className="flex items-center text-lg">
        <div className="flex h-9 w-9 items-center">
          <AILogo name={Icon} />
        </div>
        <div className="font-semibold">{providerName}</div>
      </div>

      <div className="flex items-center gap-2">
        {type === 'custom' && (
          <button
            type="button"
            title="删除供应商"
            className="cursor-pointer text-gray-400 hover:text-red-500"
            onClick={e => {
              e.preventDefault()
              e.stopPropagation()
              handleDelete()
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
        <Switch
          onClick={e => {
            e.preventDefault()
            handleEnable()
          }}
          checked={enable == 1}
        />
      </div>
    </div>
  )
}
export default ProviderCard
