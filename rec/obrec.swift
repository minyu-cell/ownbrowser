import Foundation
import ScreenCaptureKit
import AVFoundation
import CoreGraphics
import CoreMedia

func out(_ d: [String: Any]) {
  if let j = try? JSONSerialization.data(withJSONObject: d, options: []), let s = String(data: j, encoding: .utf8) { print(s) }
  fflush(stdout)
}
func fail(_ msg: String, code: Int32 = 1, extra: [String: Any] = [:]) -> Never {
  var d: [String: Any] = ["ok": false, "error": msg]; d.merge(extra) { a, _ in a }
  out(d); exit(code)
}

var args = Array(CommandLine.arguments.dropFirst())
func opt(_ k: String) -> String? { if let i = args.firstIndex(of: k), i + 1 < args.count { return args[i + 1] }; return nil }

_ = CGMainDisplayID()

let granted = CGPreflightScreenCaptureAccess()
if args.contains("--check") { out(["ok": true, "screenRecording": granted]); exit(0) }
if !granted {
  fail("화면 기록 권한 없음", code: 3, extra: ["need": "시스템 설정 > 개인정보 보호 및 보안 > 화면 및 시스템 오디오 녹음 에서 이 녹화기를 띄우는 앱(터미널 등, 책임 프로세스)을 켜야 함"])
}

final class Rec: NSObject, SCStreamOutput, SCStreamDelegate {
  let writer: AVAssetWriter
  let input: AVAssetWriterInput
  let adaptor: AVAssetWriterInputPixelBufferAdaptor
  var started = false
  var frames = 0
  var firstPTS = CMTime.invalid
  var lastBuf: CVPixelBuffer?
  var lastPTS = CMTime.invalid
  let q = DispatchQueue(label: "obrec")
  init(url: URL, w: Int, h: Int) throws {
    writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: max(2_000_000, w * h * 4), AVVideoMaxKeyFrameIntervalKey: 60],
    ])
    input.expectsMediaDataInRealTime = true
    adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
    writer.add(input)
    super.init()
  }
  func stream(_ s: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sb.isValid else { return }
    guard let att = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
          let raw = att.first?[.status] as? Int, let st = SCFrameStatus(rawValue: raw) else { return }
    let pts = CMSampleBufferGetPresentationTimeStamp(sb)
    var buf: CVPixelBuffer? = nil
    if st == .complete { buf = CMSampleBufferGetImageBuffer(sb) } else if st == .idle { buf = lastBuf } else { return }
    guard let pb = buf else { return }
    if !started { writer.startWriting(); writer.startSession(atSourceTime: pts); started = true; firstPTS = pts }
    if input.isReadyForMoreMediaData, (!lastPTS.isValid || pts > lastPTS) {
      if adaptor.append(pb, withPresentationTime: pts) { frames += 1; lastPTS = pts }
    }
    lastBuf = pb
  }
  func stream(_ stream: SCStream, didStopWithError error: Error) { FileHandle.standardError.write("stream 멈춤: \(error)\n".data(using: .utf8)!) }
}

do {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
  if args.contains("--list") {
    out(["ok": true, "windows": content.windows.filter { $0.windowLayer == 0 }.map { ["id": $0.windowID, "title": $0.title ?? "", "app": $0.owningApplication?.applicationName ?? "", "onScreen": $0.isOnScreen, "w": Int($0.frame.width), "h": Int($0.frame.height)] as [String: Any] }])
    exit(0)
  }
  var win: SCWindow?
  if let idS = opt("--window-id"), let id = UInt32(idS) { win = content.windows.first { $0.windowID == id } }
  else if let t = opt("--title") {
    let m = content.windows.filter { ($0.title ?? "").contains(t) && $0.windowLayer == 0 }
    if m.count > 1 { fail("제목에 '\(t)' 가 든 창이 \(m.count)개 — 하나만 있어야 함") }
    win = m.first
  }
  guard let w = win else { fail("창 못 찾음", code: 4) }
  let secs = Double(opt("--seconds") ?? "10") ?? 10
  let fps = Int32(opt("--fps") ?? "30") ?? 30
  guard let outPath = opt("--out") else { fail("--out 필요") }
  let url = URL(fileURLWithPath: outPath)
  try? FileManager.default.removeItem(at: url)

  let filter = SCContentFilter(desktopIndependentWindow: w)
  let scale = Int(filter.pointPixelScale > 0 ? filter.pointPixelScale : 2)
  var W = Int(w.frame.width) * scale, H = Int(w.frame.height) * scale
  W -= W % 2; H -= H % 2
  let cfg = SCStreamConfiguration()
  cfg.width = W; cfg.height = H
  cfg.minimumFrameInterval = CMTime(value: 1, timescale: fps)
  cfg.pixelFormat = kCVPixelFormatType_32BGRA
  cfg.showsCursor = false
  cfg.queueDepth = 6

  if let sa = opt("--start-at"), let ms = Double(sa) {
    let wait = ms / 1000 - Date().timeIntervalSince1970
    if wait > 0 { try await Task.sleep(nanoseconds: UInt64(wait * 1e9)) }
  }
  let rec = try Rec(url: url, w: W, h: H)
  let stream = SCStream(filter: filter, configuration: cfg, delegate: rec)
  try stream.addStreamOutput(rec, type: .screen, sampleHandlerQueue: rec.q)
  try await stream.startCapture()
  out(["ok": true, "state": "recording", "window": w.title ?? "", "windowId": w.windowID, "width": W, "height": H])
  try await Task.sleep(nanoseconds: UInt64(secs * 1e9))
  try await stream.stopCapture()
  await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
    rec.q.async {
      guard rec.started else { c.resume(); return }
      rec.input.markAsFinished()
      rec.writer.finishWriting { c.resume() }
    }
  }
  if !rec.started { fail("프레임 0장(창이 안 그려짐?)", code: 5) }
  out(["ok": true, "state": "done", "file": outPath, "frames": rec.frames, "seconds": secs])
  exit(0)
} catch {
  fail("녹화 실패: \(error.localizedDescription)", code: 2)
}
