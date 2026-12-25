// In this package, because the connections of the call library are only visible from inside it.
package com.cloudflare.realtimekit.WebRTCModule

import android.util.SparseArray
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import realtimekit.org.webrtc.AudioSource
import realtimekit.org.webrtc.FrameCryptor
import realtimekit.org.webrtc.FrameCryptorAlgorithm
import realtimekit.org.webrtc.FrameCryptorFactory
import realtimekit.org.webrtc.FrameCryptorKeyProvider
import realtimekit.org.webrtc.MediaConstraints
import realtimekit.org.webrtc.MediaStreamTrack
import realtimekit.org.webrtc.PeerConnectionFactory
import realtimekit.org.webrtc.RtpTransceiver
import realtimekit.org.webrtc.VideoSource

/**
 * Puts WebRTC's own frame encryption between the camera or microphone and the network. public/call-worker.js
 * is the browser's version of the same format. Everything that goes wrong here throws, so the call fails
 * instead of going on without encryption.
 */
class CallCryptoModule : Module() {
  private var keys: FrameCryptorKeyProvider? = null
  private val cryptors = mutableListOf<FrameCryptor>()

  override fun definition() = ModuleDefinition {
    Name("CallCrypto")

    // From here on, nothing passes this sender or receiver unless `id` has a key.
    Function("guard") { id: String, connection: Int, pipe: String, sending: Boolean ->
      onCallThread {
        val webrtc = (appContext.reactContext as? ReactContext)?.getNativeModule(WebRTCModule::class.java)
          ?: error("Calls are not ready")
        val observer = connections(webrtc).get(connection) ?: error("No such connection")
        val peer = observer.peerConnection ?: error("No such connection")
        val algorithm = FrameCryptorAlgorithm.AES_GCM
        val cryptor = if (sending) {
          val transceiver = observer.getTransceiver(pipe) ?: error("No such sender")
          withTrack(webrtc.mFactory, transceiver) {
            FrameCryptorFactory.createFrameCryptorForRtpSender(webrtc.mFactory, transceiver.sender, id, algorithm, keys())
          }
        } else {
          val receiver = peer.receivers.first { it.id() == pipe }
          FrameCryptorFactory.createFrameCryptorForRtpReceiver(webrtc.mFactory, receiver, id, algorithm, keys())
        }
        cryptors.add(cryptor)
        cryptor.setEnabled(true)
      }
    }

    Function("setKey") { id: String, key: String ->
      onCallThread { check(keys().setKey(id, 0, key.toByteArray())) { "The key was refused" } }
    }

    Function("release") { onCallThread(::release) }

    OnDestroy { onCallThread(::release) }
  }

  /**
   * The call service opens senders that have nothing to send yet. WebRTC crashes when it encrypts one of those,
   * so it gets an empty track for as long as that takes. The encryption stays when a real track comes later.
   */
  private fun <T> withTrack(factory: PeerConnectionFactory, transceiver: RtpTransceiver, work: () -> T): T {
    val sender = transceiver.sender
    if (sender.track() != null) return work()
    val video = transceiver.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO
    val source = if (video) factory.createVideoSource(false) else factory.createAudioSource(MediaConstraints())
    val track = if (video) factory.createVideoTrack("empty", source as VideoSource) else factory.createAudioTrack("empty", source as AudioSource)
    try {
      check(sender.setTrack(track, false)) { "The sender takes no track" }
      try {
        return work()
      } finally {
        sender.setTrack(null, false)
      }
    } finally {
      track.dispose()
      source.dispose()
    }
  }

  private fun keys() = keys ?: FrameCryptorFactory.createFrameCryptorKeyProvider(
    false, // each sender has a key of its own
    "chat-call-frames".toByteArray(),
    0, // no other key is tried when one does not fit
    ByteArray(0), // no mark that lets a frame through unencrypted
    -1, // keep trying after frames that do not open
    1,
    true, // drop frames while there is no key
  ).also { keys = it }

  private fun release() {
    cryptors.forEach { it.dispose() }
    cryptors.clear()
    keys?.dispose()
    keys = null
  }

  @Suppress("UNCHECKED_CAST")
  private fun connections(webrtc: WebRTCModule) =
    WebRTCModule::class.java.getDeclaredField("mPeerConnectionObservers").apply { isAccessible = true }.get(webrtc)
      as SparseArray<PeerConnectionObserver>

  /** The call library does all its work on one thread; waiting for it keeps the order of things. */
  private fun <T> onCallThread(work: () -> T): T = try {
    ThreadUtils.submitToExecutor(Callable { work() }).get()
  } catch (e: ExecutionException) {
    throw e.cause ?: e
  }
}
