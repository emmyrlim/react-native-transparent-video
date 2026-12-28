//
//  VideoSource.swift
//  react-native-transparent-video
//
//  Created by Brian Sztamfater on 03/05/2023.
//

import Foundation

struct VideoSource {
    let type: String?
    let uri: String?
    let requestHeaders: [String: String]
    /// Whether to keep the video on the device. Only applies to remote videos.
    let isCached: Bool

    init(_ json: NSDictionary?) {
        guard let json = json else {
            self.type = nil
            self.uri = nil
            self.requestHeaders = [:]
            self.isCached = false
            return
        }
        self.type = json["type"] as? String
        if let uri = json["uri"] as? String, !uri.isEmpty {
            self.uri = uri
        } else {
            self.uri = nil
        }
        var headers: [String: String] = [:]
        if let rawHeaders = json["headers"] as? [String: Any] {
            for (name, value) in rawHeaders {
                if let value = value as? String {
                    headers[name] = value
                }
            }
        }
        self.requestHeaders = headers

        let isRemote = self.uri?.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil
        self.isCached = isRemote && json["cache"] as? Bool == true
    }

    /// The url of the video, or `nil` if the source has no (valid) uri.
    var url: URL? {
        guard let uri = uri else {
            return nil
        }
        if let url = URL(string: uri) {
            return url
        }
        // The uri may contain characters that are not allowed in an url, such as spaces
        if let encoded = uri.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed) {
            return URL(string: encoded)
        }
        return nil
    }
}
