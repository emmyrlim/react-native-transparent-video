//
//  AVAsset+VideoSize.swift
//  MyTransparentVideoExample
//
//  Created by Quentin Fasquel on 22/03/2020.
//  Copyright © 2020 Quentin Fasquel. All rights reserved.
//

import AVFoundation

extension AVAsset {
    /// The size of the first video track, as encoded. The `tracks` of the asset must be loaded.
    var videoSize: CGSize { tracks(withMediaType: .video).first?.naturalSize ?? .zero }
}
