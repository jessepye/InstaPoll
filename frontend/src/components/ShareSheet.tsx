import { formatPollId } from '@instapoll/shared'
import { copyLink, pollUrl, shortUrl } from '../lib/poll'
import { navigate, pollPath } from '../lib/route'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { QrCode } from './QrCode'

export function ShareSheet({ id, question, onClose }: { id: string; question: string; onClose: () => void }) {
  const url = pollUrl(id)
  const canShare = typeof navigator.share === 'function'
  return (
    <Modal title="Share this poll" onClose={onClose}>
      <p className="modal-sub">Scan the code, or send the link. Anyone with it can vote.</p>
      <div className="share-qr">
        <QrCode url={url} label={`QR code for ${shortUrl(id)}`} />
      </div>
      <p className="share-code">Poll code <strong>{formatPollId(id)}</strong></p>
      <div className="share-link">
        <code>{shortUrl(id)}</code>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => copyLink(id)} data-autofocus>
          <Icon name="copy" />Copy
        </button>
      </div>
      <div className="share-buttons">
        {canShare && (
          <button
            type="button" className="btn"
            onClick={() => navigator.share({ title: question, text: question, url }).catch(() => {})}
          >
            <Icon name="share" />Share…
          </button>
        )}
        <button
          type="button" className="btn" style={canShare ? undefined : { gridColumn: '1 / -1' }}
          onClick={() => {
            onClose()
            navigate(pollPath(id, true))
          }}
        >
          <Icon name="present" />Present
        </button>
      </div>
    </Modal>
  )
}
